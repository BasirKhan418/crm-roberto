/**
 * M02/B6: email templates and document texts (pure helpers + validator).
 */
import { describe, expect, it } from "vitest";

import {
  ensureBodyHasLink,
  escapeHtml,
  findUnknownVariables,
  localizedOrNull,
  substituteTemplate,
  templateIncludesLink,
  toPlainText,
} from "@/lib/company-settings/templates";
import {
  collectUnknownTemplateVariables,
  companyDefaultsSchema,
  updateCompanySettingsSchema,
} from "@/validators/company-settings.schema";

describe("findUnknownVariables", () => {
  it("accepts the six allowed variables, with or without inner spaces", () => {
    expect(findUnknownVariables("{{clientName}} {{ documentNumber }} {{amount}} {{dueDate}} {{companyName}} {{link}}")).toEqual([]);
  });

  it("lists unknown variables once, in order", () => {
    expect(findUnknownVariables("Hi {{clientEmail}}, {{total}} {{clientEmail}} {{}}")).toEqual(["clientEmail", "total", ""]);
  });

  it("returns nothing for empty text", () => {
    expect(findUnknownVariables(null)).toEqual([]);
    expect(findUnknownVariables("")).toEqual([]);
  });
});

describe("substituteTemplate", () => {
  const values = { clientName: "Dupont & Fils <script>", documentNumber: "DEV-2026-004", link: "https://x.test/s/abc" };

  it("replaces allowed variables and blanks missing values", () => {
    expect(substituteTemplate("{{clientName}} – {{documentNumber}} – {{amount}}", values)).toBe("Dupont & Fils <script> – DEV-2026-004 – ");
  });

  it("escapes HTML in values in html mode", () => {
    expect(substituteTemplate("<p>{{clientName}}</p>", values, { html: true })).toBe("<p>Dupont &amp; Fils &lt;script&gt;</p>");
    expect(escapeHtml(`"'`)).toBe("&quot;&#39;");
  });

  it("leaves unknown variables untouched", () => {
    expect(substituteTemplate("{{secret}} {{link}}", values)).toBe("{{secret}} https://x.test/s/abc");
  });
});

describe("ensureBodyHasLink", () => {
  it("appends the signing link when the body doesn't contain it (EN and FR)", () => {
    expect(ensureBodyHasLink({ body: "Hello", link: "https://l", kind: "quoteSend", locale: "en" })).toBe("Hello\n\nSigning link: https://l");
    expect(ensureBodyHasLink({ body: "Bonjour", link: "https://l", kind: "quoteSend", locale: "fr" })).toBe("Bonjour\n\nLien de signature : https://l");
    expect(ensureBodyHasLink({ body: "  ", link: "https://p", kind: "invoiceSend", locale: "en" })).toBe("Payment link: https://p");
    expect(ensureBodyHasLink({ body: "x", link: "https://p", kind: "invoiceSend", locale: "fr" })).toBe("x\n\nLien de paiement : https://p");
  });

  it("does nothing when the link is already there or there is no link", () => {
    expect(ensureBodyHasLink({ body: "Sign: https://l", link: "https://l", kind: "quoteSend", locale: "en" })).toBe("Sign: https://l");
    expect(ensureBodyHasLink({ body: "Hello", link: null, kind: "invoiceSend", locale: "en" })).toBe("Hello");
    expect(ensureBodyHasLink({ body: "Hello", link: "  ", kind: "invoiceSend", locale: "en" })).toBe("Hello");
  });

  it("templateIncludesLink detects {{link}}", () => {
    expect(templateIncludesLink("Sign here {{ link }}")).toBe(true);
    expect(templateIncludesLink("No link")).toBe(false);
    expect(templateIncludesLink(null)).toBe(false);
  });
});

describe("toPlainText / localizedOrNull", () => {
  it("strips HTML but keeps line breaks", () => {
    expect(toPlainText("<b>TVA</b> non applicable<br/>art. 57<!-- x -->\r\nLigne 3")).toBe("TVA non applicable\nart. 57\nLigne 3");
  });

  it("returns the trimmed locale text or null", () => {
    expect(localizedOrNull({ en: " A ", fr: "" }, "en")).toBe("A");
    expect(localizedOrNull({ en: "A", fr: "  " }, "fr")).toBeNull();
    expect(localizedOrNull(null, "fr")).toBeNull();
  });
});

describe("validators/company-settings.schema", () => {
  it("rejects unknown template variables and reports them per field", () => {
    const body = { emailTemplates: { quoteSend: { subject: { fr: "Devis {{documentNumber}} pour {{clientEmail}}" } } } };
    const parsed = updateCompanySettingsSchema.safeParse(body);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].path.join(".")).toBe("emailTemplates.quoteSend.subject.fr");
    expect(parsed.error?.issues[0].message).toContain("companySettings.unknownVariables");
    expect(collectUnknownTemplateVariables(body)).toEqual({ "emailTemplates.quoteSend.subject.fr": ["clientEmail"] });
    expect(collectUnknownTemplateVariables(null)).toEqual({});
  });

  it("strips HTML from document texts and enforces lengths", () => {
    const parsed = updateCompanySettingsSchema.parse({ documentTexts: { legalMentions: { fr: "<p>RCS B123</p>", en: null } } });
    expect(parsed.documentTexts?.legalMentions).toEqual({ fr: "RCS B123", en: null });
    expect(updateCompanySettingsSchema.safeParse({ documentTexts: { quoteFooter: { en: "x".repeat(4001) } } }).success).toBe(false);
    expect(updateCompanySettingsSchema.safeParse({ emailTemplates: { invoiceSend: { subject: { en: "x".repeat(201) } } } }).success).toBe(false);
  });

  it.each([
    [{ paymentTermsDays: -1 }, "paymentTermsDays"],
    [{ paymentTermsDays: 366 }, "paymentTermsDays"],
    [{ paymentTermsDays: 1.5 }, "paymentTermsDays"],
    [{ quoteValidityDays: 0 }, "quoteValidityDays"],
    [{ allowedVatRates: [] }, "allowedVatRates"],
    [{ allowedVatRates: [17, 17] }, "allowedVatRates"],
    [{ allowedVatRates: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, "allowedVatRates"],
    [{ allowedVatRates: [101] }, "allowedVatRates.0"],
    [{ defaultVatRate: 8, allowedVatRates: [0, 17] }, "defaultVatRate"],
  ])("rejects defaults %j at %s", (defaults, path) => {
    const parsed = companyDefaultsSchema.safeParse(defaults);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path.join("."))).toContain(path);
  });

  it("accepts valid defaults and strips unknown keys (companyId)", () => {
    const parsed = updateCompanySettingsSchema.parse({
      companyId: "64b0000000000000000000ff",
      defaults: { paymentTermsDays: 45, defaultVatRate: 8, allowedVatRates: [0, 8, 17], paymentTermsText: { fr: "45 jours" } },
    });
    expect(parsed).toEqual({
      defaults: { paymentTermsDays: 45, defaultVatRate: 8, allowedVatRates: [0, 8, 17], paymentTermsText: { fr: "45 jours" } },
    });
  });

  it("requires at least one section", () => {
    expect(updateCompanySettingsSchema.safeParse({}).success).toBe(false);
  });
});
