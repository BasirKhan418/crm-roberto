/** M04/B3: BOQ numbering read verbatim, its level and gaps (lib/tenders/numbering.ts). */
import { describe, expect, it } from "vitest";

import { isNumberingGap, numberingLevel, numberingParts, splitNumbering } from "@/lib/tenders/numbering";

describe("splitNumbering", () => {
  it.each([
    ["1 TERRASSEMENTS", "1", "TERRASSEMENTS"],
    ["1.1 Décapage", "1.1", "Décapage"],
    ["2.3.1 Béton armé", "2.3.1", "Béton armé"],
    ["1.2.3.4.5.6 Deep", "1.2.3.4.5.6", "Deep"],
    ["A.1 Installation", "A.1", "Installation"],
    ["A - GROS OEUVRE", "A", "GROS OEUVRE"],
    ["LOT 02 Charpente", "LOT 02", "Charpente"],
    ["LOT02 Charpente", "LOT02", "Charpente"],
    ["1-2 Fouilles", "1-2", "Fouilles"],
    ["1. TERRASSEMENTS", "1.", "TERRASSEMENTS"],
    ["01.02 Murs", "01.02", "Murs"],
    ["3) Peinture", "3", "Peinture"],
    ["12", "12", ""],
  ])("%j → number %j, rest %j", (text, number, rest) => {
    expect(splitNumbering(text)).toEqual({ number, rest });
  });

  it.each([["MUR en briques"], ["Décapage"], ["LE mur"], ["TOTAL"], ["ABC.DEF texte"], ["LOT GROS"], [""], ["m² 12"]])("%j has no numbering", (text) => {
    expect(splitNumbering(text)).toBeNull();
  });
});

describe("numberingLevel", () => {
  it.each([
    ["1", 0],
    ["1.", 0],
    ["1.1", 1],
    ["1.1.1", 2],
    ["A.1", 1],
    ["1-2-3", 2],
    // Client report 17 Dec 2026 B3/B4: lots are top level, "02.3" nests under "LOT 02".
    ["LOT 02", 0],
    ["LOT 02.1", 1],
    ["1.2.3.4.5.6.7.8", 6],
    [null, 0],
    ["", 0],
  ])("%j → %d", (number, level) => {
    expect(numberingLevel(number)).toBe(level);
  });
});

describe("LOT numbering with letters (M04/T1)", () => {
  it("accepts a single-letter LOT and reads a 2–3 letter LOT word as text", () => {
    expect(splitNumbering("LOT A Gros oeuvre")).toEqual({ number: "LOT A", rest: "Gros oeuvre" });
    expect(splitNumbering("LOT CVC Chauffage")).toBeNull();
  });
});

describe("numberingParts and gaps", () => {
  it("splits the last group", () => {
    expect(numberingParts("1.2.3")).toEqual({ parent: "1.2", last: "3" });
    expect(numberingParts("7")).toEqual({ parent: "", last: "7" });
    expect(numberingParts("LOT 2")).toEqual({ parent: "", last: "2" });
    expect(numberingParts("")).toBeNull();
  });

  it.each([
    ["1.1", "1.3", true],
    ["1.1", "1.2", false],
    ["1.9", "1.10", false],
    ["01", "02", false],
    ["01", "03", true],
    ["A", "C", true],
    ["A", "B", false],
    ["1.1", "2.3", false],
    ["1.2", "1.1", false],
    ["Z", "Z", false],
    ["1a", "1c", false],
    ["1.a", "1.c", true],
    ["1.a", "1.b", false],
    ["1.z", "1.a", false],
    ["1.1", "1.a", false],
  ])("%j then %j → gap %s", (previous, current, gap) => {
    expect(isNumberingGap(previous, current)).toBe(gap);
  });
});
