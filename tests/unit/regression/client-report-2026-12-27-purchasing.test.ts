/** Client report 27 Dec 2026, purchasing part: BUG-06 (offer total) and the checks added with it. */
import { describe, expect, it } from "vitest";

import { canReceiveGoodsUi } from "@/lib/materials/ui-access";
import { canValidateAndSend, remainingAfterReceipt, type PoActionContext } from "@/lib/materials/ui-po";
import { computedOfferTotal, offerBadges, offerTotal, offerTotalMismatch } from "@/lib/purchasing/offers";
import { searchUnits } from "@/lib/units/catalog";
import { unitText } from "@/lib/units/display";

describe("BUG-06 supplier offer: total = quantity × unit price", () => {
  const stale = { unitPrices: [9], totalExclTax: 9, deliveryDate: null };

  it("100 m² at 9,00 €/m² is 900,00 €, whatever total was read or typed", () => {
    expect(computedOfferTotal([9], [100])).toBe(900);
    expect(offerTotal(stale, [100])).toBe(900);
    expect(offerTotalMismatch(stale, [100])).toEqual({ typed: 9, computed: 900 });
  });

  it("the comparison no longer calls the wrong 9,00 € the cheapest", () => {
    const badges = offerBadges(
      [
        { supplierId: "a", status: "answered", offer: stale },
        { supplierId: "b", status: "answered", offer: { unitPrices: [8.5], totalExclTax: 850, deliveryDate: null } },
      ],
      [100],
      null
    );
    expect(badges.get("a")).toMatchObject({ cheapest: false, total: 900 });
    expect(badges.get("b")).toMatchObject({ cheapest: true, total: 850 });
  });

  it("accepts rounding cents, and compares only when every article is priced", () => {
    expect(offerTotalMismatch({ unitPrices: [0.335], totalExclTax: 1 }, [3])).toBeNull();
    expect(offerTotalMismatch({ unitPrices: [9, null], totalExclTax: 9 }, [100, 2])).toBeNull();
    expect(computedOfferTotal([9, null], [100, 2])).toBeNull();
    // Not every article priced: the supplier's own total stays the reference, else what is priced so far.
    expect(offerTotal({ unitPrices: [9, null], totalExclTax: 950, deliveryDate: null }, [100, 2])).toBe(950);
    expect(offerTotal({ unitPrices: [9, null], totalExclTax: null, deliveryDate: null }, [100, 2])).toBe(900);
    expect(offerTotal({ unitPrices: [null], totalExclTax: 450, deliveryDate: null }, [100])).toBe(450);
  });
});

describe("UX-19 units", () => {
  it("proposes the client's units first and finds them while typing", () => {
    expect(searchUnits("", "fr").slice(0, 9)).toEqual(["m²", "m³", "ml", "kg", "tonne", "pièce", "heure", "jour", "forfait"]);
    expect(searchUnits("ton", "fr")).toContain("tonne");
    expect(searchUnits("m2", "fr")).toContain("m²");
    expect(searchUnits("palette spéciale", "fr")).toEqual([]);
  });

  it("writes the same unit the same way, and leaves a custom unit alone", () => {
    expect(["m2", "m^2", "KG", "t", "ML"].map((unit) => unitText(unit))).toEqual(["m²", "m²", "kg", "tonne", "ml"]);
    expect(unitText("palette spéciale")).toBe("palette spéciale");
  });
});

describe("UX-21 « Valider et envoyer »", () => {
  const context = (patch: Partial<PoActionContext>): PoActionContext => ({ status: "draft", hasReceipts: false, submittedById: null, userId: "me", role: "manager", rights: { canEdit: true, canManage: true, canDelete: true }, ...patch });

  it("only for a person who may also approve the order", () => {
    expect(canValidateAndSend(context({ role: "administrator" }))).toBe(true);
    expect(canValidateAndSend(context({}))).toBe(false);
    expect(canValidateAndSend(context({ status: "pending_approval", submittedById: "someone" }))).toBe(true);
    expect(canValidateAndSend(context({ status: "pending_approval", submittedById: "me" }))).toBe(false);
    expect(canValidateAndSend(context({ role: "administrator", rights: { canEdit: true, canManage: false, canDelete: true } }))).toBe(false);
    expect(canValidateAndSend(context({ role: "administrator", status: "sent" }))).toBe(false);
  });
});

describe("UX-22 reception", () => {
  it("what is left follows the typed quantity", () => {
    expect(remainingAfterReceipt(100, "40")).toBe(60);
    expect(remainingAfterReceipt(12.5, "12,5")).toBe(0);
    expect(remainingAfterReceipt(10, "12")).toBe(-2);
    expect(remainingAfterReceipt(10, "")).toBe(10);
    expect(remainingAfterReceipt(10, "abc")).toBeNull();
  });

  it("offered to the office and to field staff, not to a reader", () => {
    const featureFlags = { construction: true };
    expect(canReceiveGoodsUi({ role: "administrator", featureFlags })).toBe(true);
    expect(canReceiveGoodsUi({ role: "technician", featureFlags })).toBe(true);
    expect(canReceiveGoodsUi({ role: "read_only", featureFlags })).toBe(false);
    expect(canReceiveGoodsUi({ role: "administrator", featureFlags: { construction: false } })).toBe(false);
  });
});
