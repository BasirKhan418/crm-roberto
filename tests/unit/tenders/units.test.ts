/** M04/B3: BOQ units (lib/tenders/units.ts): verbatim on the row, normalised code for maths/UI. */
import { describe, expect, it } from "vitest";

import { isUnitToken, normalizeUnit } from "@/lib/tenders/units";

describe("normalizeUnit", () => {
  it.each([
    ["m²", "m2"],
    ["m2", "m2"],
    ["M2", "m2"],
    [" M² ", "m2"],
    ["ml", "ml"],
    ["m.l.", "ml"],
    ["M.L", "ml"],
    ["u", "u"],
    ["U", "u"],
    ["unité", "u"],
    ["Unité", "u"],
    ["pce", "u"],
    ["Pièce", "u"],
    ["ens", "ens"],
    ["Ens.", "ens"],
    ["ensemble", "ens"],
    ["ft", "fft"],
    ["Fft", "fft"],
    ["forfait", "fft"],
    ["FORFAIT", "fft"],
    ["m3", "m3"],
    ["m³", "m3"],
    ["kg", "kg"],
    ["T", "t"],
    ["tonnes", "t"],
    ["l", "l"],
    ["L", "l"],
    ["h", "h"],
    ["heures", "h"],
    ["m", "m"],
  ])("%j → %s", (unit, code) => {
    expect(normalizeUnit(unit)).toBe(code);
    expect(isUnitToken(unit.trim())).toBe(true);
  });

  it.each([["km"], ["zz"], ["palette"], [""], ["   "], [null], [undefined]])("unknown %j → null", (unit) => {
    expect(normalizeUnit(unit)).toBeNull();
  });
});
