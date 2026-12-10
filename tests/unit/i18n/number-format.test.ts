/** Client QA G-01 / G-03: numbers typed and shown in the user's language; Zod's English never reaches the UI. */
import { describe, expect, it } from "vitest";

import { amountInputText, formatPercentNumber, parseLocaleDecimal } from "@/lib/i18n/number-format";
import { isZodBuiltinMessage, resolveTranslatedText } from "@/lib/i18n/messages";
import { eurosToCents } from "@/lib/price";

const spaces = (text: string) => text.replace(/[  ]/g, " ");

describe("parseLocaleDecimal", () => {
  it.each([
    ["12,50", 12.5],
    ["12.50", 12.5],
    ["1 234,5", 1234.5],
    ["1 234,50", 1234.5],
    ["1.234,50", 1234.5],
    ["1,234.50", 1234.5],
    ["120", 120],
  ])("%s → %s", (text, expected) => {
    expect(parseLocaleDecimal(text)).toBe(expected);
  });

  it("is null for blank text and NaN for text that is not a number", () => {
    expect(parseLocaleDecimal("")).toBeNull();
    expect(parseLocaleDecimal("  ")).toBeNull();
    expect(parseLocaleDecimal("abc")).toBeNaN();
    expect(parseLocaleDecimal("12,5,0x")).toBeNaN();
  });
});

describe("eurosToCents", () => {
  it("keeps the cents of a French decimal comma (it used to drop them: 12,50 → 1200)", () => {
    expect(eurosToCents("12,50")).toBe(1250);
    expect(eurosToCents("12.50")).toBe(1250);
    expect(eurosToCents(12.5)).toBe(1250);
    expect(eurosToCents("")).toBeNaN();
  });
});

describe("formatPercentNumber / amountInputText", () => {
  it("writes percentages the French or English way", () => {
    expect(spaces(formatPercentNumber("fr", 17))).toBe("17 %");
    expect(formatPercentNumber("en", 17)).toBe("17%");
    expect(spaces(formatPercentNumber("fr", 12.5, 1, 1))).toBe("12,5 %");
    expect(formatPercentNumber("en", 12.5, 1, 1)).toBe("12.5%");
  });

  it("gives editable amounts with the decimal separator of the language", () => {
    expect(amountInputText(12050, "fr")).toBe("120,50");
    expect(amountInputText(12050, "en")).toBe("120.50");
  });
});

describe("Zod's built-in messages", () => {
  it("are recognised and shown as a translated message", () => {
    expect(isZodBuiltinMessage("Invalid input: expected string, received null")).toBe(true);
    expect(isZodBuiltinMessage("Too small: expected string to have >=1 characters")).toBe(true);
    expect(resolveTranslatedText("fr", "Invalid input: expected string, received null")).toBe("Saisie invalide");
    expect(resolveTranslatedText("en", "Invalid input: expected string, received null")).toBe("Invalid input");
  });

  it("leave the application's own texts alone", () => {
    expect(isZodBuiltinMessage("Invalid email address for this client")).toBe(false);
    expect(resolveTranslatedText("fr", "Le prix est requis")).toBe("Le prix est requis");
  });
});
