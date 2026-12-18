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
    // 18 Dec 2026 (I17): the colour is a plain inline value on the link and on its inner span; a mail app that drops
    // the stylesheet, or one that ignores "!important" inline (Outlook), still paints white on the dark cell.
    const anchor = html.match(/<a [^>]*class="cta-button"[^>]*>/)?.[0] ?? "";
    expect(anchor).toContain("background-color:#0f172a");
    expect(anchor).toContain("color:#ffffff");
    expect(anchor).not.toContain("!important");
    expect(html).toContain('<td bgcolor="#0f172a"');
    expect(html).toContain('<span style="color:#ffffff;text-decoration:none;">Consulter et signer le devis</span>');
    expect(html).toMatch(/a\.cta-button:visited[^{]*\{[^}]*color:\s*#ffffff !important/);
    expect(html).toContain("<v:roundrect");
  });
});
