/** M10 security review (A03): CSV cells that start like a formula are neutralised; amounts keep their exact bytes. */
import { describe, expect, it } from "vitest";

import { buildTableCsvBuffer, escapeCsvCell, neutralizeFormulaCell } from "@/lib/exports/table-export";

describe("neutralizeFormulaCell / escapeCsvCell", () => {
  it.each([
    ["=HYPERLINK(\"http://evil\",\"x\")", "'=HYPERLINK(\"http://evil\",\"x\")"],
    ["+cmd|' /C calc'!A0", "'+cmd|' /C calc'!A0"],
    ["-2+3", "'-2+3"],
    ["@SUM(A1:A2)", "'@SUM(A1:A2)"],
    ["\tTAB", "'\tTAB"],
    ["\rCR", "'\rCR"],
  ])("prefixes %j", (input, expected) => {
    expect(neutralizeFormulaCell(input)).toBe(expected);
  });

  it.each([["-12.50"], ["-12,50"], ["+3"], ["-0.5"], ["Dupont"], [""], ["a=b"]])("keeps %j", (input) => {
    expect(neutralizeFormulaCell(input)).toBe(input);
  });

  it("never touches numbers", () => {
    expect(neutralizeFormulaCell(-12.5)).toBe(-12.5);
    expect(escapeCsvCell(-12.5)).toBe("-12.5");
  });

  it("quotes a neutralised cell that contains separators", () => {
    expect(escapeCsvCell("=1,2")).toBe("\"'=1,2\"");
    expect(escapeCsvCell("=A1")).toBe("'=A1");
  });

  it("buildTableCsvBuffer applies it to every data cell", () => {
    const csv = buildTableCsvBuffer(["name", "amount"], [{ name: "=EVIL()", amount: -10 }]).toString("utf8");
    expect(csv).toContain("'=EVIL()");
    expect(csv).toContain("-10");
  });
});
