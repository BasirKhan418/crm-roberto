/**
 * Client report 17 Dec 2026 — R18 (browser re-test): « Créer le fournisseur » reuses a supplier of the same name
 * instead of creating a duplicate (a first click whose link failed had already created it).
 */
import { describe, expect, it } from "vitest";

import { findSupplierByName } from "@/components/expenses/unlinked-supplier-actions";

const suppliers = [
  { _id: "a", fullName: "Brico Depot SARL" },
  { _id: "b", fullName: "Jean Martin", companyName: "Matériaux Dupont SA" },
];

describe("findSupplierByName", () => {
  it("matches by name or company name, ignoring case, accents and spaces", () => {
    expect(findSupplierByName(suppliers, "  MATERIAUX   dupont sa ")?._id).toBe("b");
    expect(findSupplierByName(suppliers, "brico depot sarl")?._id).toBe("a");
  });
  it("returns null for another supplier or an empty name", () => {
    expect(findSupplierByName(suppliers, "Matériaux Durand SA")).toBeNull();
    expect(findSupplierByName(suppliers, " ")).toBeNull();
  });
});
