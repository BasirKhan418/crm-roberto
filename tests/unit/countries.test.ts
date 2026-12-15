import { describe, expect, it } from "vitest";

import { countryCodeOf, countryName, countryOptions } from "@/lib/countries";

describe("country list (report v3 I8)", () => {
  it("starts with Luxembourg and its neighbours, then sorts by name in the user's language", () => {
    const fr = countryOptions("fr");
    expect(fr.slice(0, 4).map((option) => option.code)).toEqual(["LU", "FR", "BE", "DE"]);
    expect(fr.find((option) => option.code === "DE")?.name).toBe("Allemagne");
    const rest = fr.slice(4).map((option) => option.name);
    expect(rest).toEqual([...rest].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" })));
    expect(countryOptions("en").find((option) => option.code === "DE")?.name).toBe("Germany");
  });

  it("reads a stored code or name in either language", () => {
    expect(countryCodeOf("lu")).toBe("LU");
    expect(countryCodeOf("Luxembourg")).toBe("LU");
    expect(countryCodeOf("allemagne")).toBe("DE");
    expect(countryCodeOf("Germany")).toBe("DE");
    expect(countryCodeOf("Belgique ")).toBe("BE");
    expect(countryCodeOf("Atlantide")).toBeNull();
    expect(countryCodeOf("")).toBeNull();
    expect(countryName("xx-bad", "fr")).toBe("xx-bad");
  });
});

import { addTag } from "@/components/ui/tag-input";

describe("tag chips (report v3 I8)", () => {
  it("adds a cleaned tag once, case ignored", () => {
    expect(addTag([], "  toiture   terrasse ")).toEqual(["toiture terrasse"]);
    expect(addTag(["Toiture"], "toiture")).toEqual(["Toiture"]);
    expect(addTag(["Toiture"], " ")).toEqual(["Toiture"]);
    expect(addTag([], "x".repeat(60))[0]).toHaveLength(40);
  });
});
