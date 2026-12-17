/**
 * Client report 17 Dec 2026, expenses / OCR.
 * R17: a supplier name read in capitals is put in normal case; a matched supplier keeps its stored name.
 * R19: the project printed on a receipt is found by its number in any spacing, its street (with or without the house
 * number or postal code), its city + street, or a 2-word name; the best score wins, a tie gives nothing.
 */
import { describe, expect, it } from "vitest";

import { projectInText, projectMatchScore, type ProjectCandidate } from "@/lib/expenses/ocr-amounts";
import { preferredSupplierName, tidyOcrSupplierName } from "@/lib/expenses/ocr-supplier-name";

const PROJECTS: ProjectCandidate[] = [
  {
    id: "p1",
    number: "PRJ-2026-003",
    name: "Rénovation façade",
    siteAddress: { street: "12 rue des Tilleuls", postalCode: "L-1234", city: "Luxembourg" },
  },
  {
    id: "p2",
    number: "PRJ-2026-004",
    name: "Extension maison Weber",
    siteAddress: { street: "3 route d'Arlon", postalCode: "L-8008", city: "Strassen" },
  },
];

describe("R19: project matching from the receipt text", () => {
  it.each([
    ["Réf. chantier : PRJ-2026-003", "p1"],
    ["Réf. chantier : PRJ 2026 003", "p1"],
    ["Ref PRJ2026003 livraison", "p1"],
    ["prj-2026-004", "p2"],
  ])("the project number in any spacing: %j → %s", (text, expected) => {
    expect(projectInText(text, PROJECTS)).toBe(expected);
  });

  it("a number that only starts like the project's is not it", () => {
    expect(projectInText("Commande PRJ-2026-0031", PROJECTS)).toBeNull();
  });

  it("the street name without the house number or the postal code", () => {
    expect(projectInText("Livraison rue des Tilleuls", PROJECTS)).toBe("p1");
    expect(projectInText("Livré route d'Arlon", PROJECTS)).toBe("p2");
  });

  it("the city and the street", () => {
    expect(projectInText("Adresse de livraison : rue des Tilleuls, Luxembourg", PROJECTS)).toBe("p1");
    expect(projectMatchScore("rue des Tilleuls Luxembourg", PROJECTS[0])).toBeGreaterThan(
      projectMatchScore("rue des Tilleuls", PROJECTS[0])
    );
  });

  it("the city or the postal code alone is not enough (usually the supplier's own address)", () => {
    expect(projectInText("Matériaux SA, L-8008 Strassen", PROJECTS)).toBeNull();
  });

  it("a 2-word project name", () => {
    expect(projectInText("Chantier rénovation façade", PROJECTS)).toBe("p1");
  });

  it("several projects named: the best score wins instead of giving up", () => {
    // p1 by its number (strong), p2 only by its street (weak).
    expect(projectInText("PRJ-2026-003 — livraison depuis route d'Arlon", PROJECTS)).toBe("p1");
  });

  it("an exact tie of the best score gives nothing", () => {
    expect(projectInText("PRJ-2026-003 et PRJ-2026-004", PROJECTS)).toBeNull();
    expect(projectInText("Facture sans référence", PROJECTS)).toBeNull();
  });
});

describe("R17: supplier name read on the receipt", () => {
  it.each([
    ["MATERIAUX DU NORD SA", "Materiaux du Nord SA"],
    ["BRICO-DEPOT  SARL", "Brico-Depot SARL"],
    ["L'ATELIER D'ARLON", "L'Atelier d'Arlon"],
    ["ÉLECTRICITÉ WEBER S.A.", "Électricité Weber S.A."],
    ["Matériaux du Nord S.A.", "Matériaux du Nord S.A."],
    ["  ", null],
    [null, null],
  ])("%j → %j", (input, expected) => {
    expect(tidyOcrSupplierName(input)).toBe(expected);
  });

  it("a matched supplier keeps its stored name over the OCR text", () => {
    expect(preferredSupplierName("MATERIAUX DU NORD", "Matériaux du Nord")).toBe("Matériaux du Nord");
    expect(preferredSupplierName("MATERIAUX DU NORD", null)).toBe("Materiaux du Nord");
    expect(preferredSupplierName(null, "  ")).toBeNull();
  });
});
