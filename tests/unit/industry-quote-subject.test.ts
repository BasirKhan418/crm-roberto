/** Client QA G-08: the quote subject example follows the company's trade. */
import { describe, expect, it } from "vitest";

import { QUOTE_SUBJECT_EXAMPLES, quoteSubjectPlaceholder } from "@/lib/industry/quote-subject";
import { validatedIndustryTemplateSeeds } from "@/scripts/seed-industry-templates";

describe("quoteSubjectPlaceholder", () => {
  it("gives a garage servicing / brake pad examples, never the IT ones", () => {
    const fr = quoteSubjectPlaceholder({ locale: "fr", industryKey: "garage" });
    expect(fr).toContain("plaquettes de frein");
    expect(fr).toContain("vidange");
    expect(fr).not.toMatch(/site web|POS/i);
    expect(quoteSubjectPlaceholder({ locale: "en", industryKey: "garage" })).toContain("brake pad");
  });

  it("prefers the company's own wording, and falls back to a neutral example", () => {
    expect(quoteSubjectPlaceholder({ locale: "fr", industryKey: "garage", terminology: { quoteSubjectExamples: { fr: "Ex. : contrôle technique" } } })).toBe("Ex. : contrôle technique");
    expect(quoteSubjectPlaceholder({ locale: "fr", industryKey: null })).not.toMatch(/site web|POS/i);
    expect(quoteSubjectPlaceholder({ locale: "en", industryKey: "unknown_trade" })).toMatch(/^e\.g\./);
  });

  it("has a short example in both languages for every published industry", () => {
    for (const template of validatedIndustryTemplateSeeds()) {
      const example = QUOTE_SUBJECT_EXAMPLES[template.key];
      expect(example, template.key).toBeTruthy();
      expect(example.en.length, template.key).toBeLessThanOrEqual(40);
      expect(example.fr.length, template.key).toBeLessThanOrEqual(40);
    }
  });
});
