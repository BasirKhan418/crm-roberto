/** M03/F5: language of the public share page from Accept-Language. */
import { describe, expect, it } from "vitest";

import { preferredShareLocale } from "@/lib/share/locale";

describe("preferredShareLocale", () => {
  it("picks the best ranked EN/FR language, French by default", () => {
    expect(preferredShareLocale("en-GB,en;q=0.9")).toBe("en");
    expect(preferredShareLocale("fr-LU,fr;q=0.9,en;q=0.8")).toBe("fr");
    expect(preferredShareLocale("de-LU,de;q=0.9,en;q=0.5")).toBe("en");
    expect(preferredShareLocale("en;q=0.4,fr;q=0.8")).toBe("fr");
    expect(preferredShareLocale("en;q=0")).toBe("fr");
    expect(preferredShareLocale("")).toBe("fr");
    expect(preferredShareLocale(null)).toBe("fr");
  });
});
