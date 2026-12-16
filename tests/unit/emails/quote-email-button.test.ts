/** Client report 16 Dec 2026: the "sign the quote" button reads white on dark, whatever the mail app keeps. */
import { describe, expect, it } from "vitest";

import { getQuoteEmailTemplate } from "@/emails/quoteEmailTemplate";

describe("quote e-mail button", () => {
  it("uses white text on the dark button in the stylesheet and in the inline style", () => {
    const html = getQuoteEmailTemplate({
      messageBody: "Bonjour,\nVeuillez trouver notre devis.",
      subject: "Devis DEV-2026-0042",
      company: { companyName: "Bâti SARL", ownerName: "", address: "", phone: "", email: "", vatNumber: "", logoUrl: null },
      client: { fullName: "Jean Client", companyName: null, email: "jean@example.test" },
      quote: { quoteNumber: "DEV-2026-0042", date: "01/12/2026", totalIncludingTax: "1 170,00 €", validityDays: 30 },
      locale: "fr",
      signLinkUrl: "https://example.test/sign/abc",
    });
    const rule = html.match(/\.cta-button \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("background: #0f172a");
    expect(rule).toContain("color: #ffffff !important");
    expect(html).toContain('<span style="color:#ffffff !important;">Consulter et signer le devis</span>');
  });
});
