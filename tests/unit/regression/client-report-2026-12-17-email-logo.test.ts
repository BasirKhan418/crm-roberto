/**
 * Client report 17 Dec 2026 — I16 / I17. The company logo of quote, amendment, invoice and reminder e-mails is sent
 * as an inline PNG (cid:company-logo) read from storage, never as a remote <img> a mail app may block; when it cannot
 * be read the block is removed (no broken image). The call-to-action stays white once visited.
 */
import { Readable } from "stream";

import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const objects = new Map<string, Buffer>();
vi.mock("@/lib/storage/driver", () => ({
  getStorageDriver: () => ({
    getObjectStream: async (key: string) => {
      const body = objects.get(key);
      if (!body) throw new Error("not found");
      return Readable.from([body]);
    },
  }),
}));

import { getQuoteEmailTemplate } from "@/emails/quoteEmailTemplate";
import { buildReminderEmailHtml } from "@/lib/email";
import { LOGO_START, loadInlineLogo, storageKeyOfLogoUrl, withInlineLogo } from "@/lib/email-logo";

const BUCKET = "roby-test-bucket";
const KEY = "companies/c1/logos/2026/12/logo.svg";
const URL_OF_KEY = `https://${BUCKET}.s3.eu-west-3.amazonaws.com/${KEY}`;

beforeEach(async () => {
  vi.stubEnv("AWS_S3_BUCKET", BUCKET);
  objects.set(KEY, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="90"><rect width="300" height="90" fill="#0f766e"/></svg>'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  objects.clear();
});

describe("I16 inline company logo", () => {
  it("reads the stored logo (even an SVG) and attaches it as a PNG with Content-ID company-logo", async () => {
    expect(storageKeyOfLogoUrl(URL_OF_KEY)).toBe(KEY);
    const logo = await loadInlineLogo(URL_OF_KEY);
    expect(logo).toMatchObject({ filename: "logo.png", contentType: "image/png", cid: "company-logo", contentDisposition: "inline" });
    const meta = await sharp(logo!.content).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBeLessThanOrEqual(400);
  });

  it("keeps the logo block of a reminder e-mail and sends the image inline", async () => {
    const html = buildReminderEmailHtml({
      params: { to: "c@test.lu", clientName: "Client", companyName: "APPLUX", invoiceNumber: "FAC-2026-007", subject: "Rappel", htmlBody: "<p>Bonjour</p>", logoUrl: URL_OF_KEY },
      locale: "fr",
    });
    expect(html).toContain('src="cid:company-logo"');
    expect(html).not.toMatch(/<img[^>]+src="https?:/);
    const sent = await withInlineLogo(html, URL_OF_KEY);
    expect(sent.attachments).toHaveLength(1);
    expect(sent.html).toContain('src="cid:company-logo"');
  });

  it("removes the logo block when the logo cannot be read (no broken image)", async () => {
    const missing = `https://${BUCKET}.s3.eu-west-3.amazonaws.com/companies/c1/logos/missing.png`;
    const html = buildReminderEmailHtml({
      params: { to: "c@test.lu", clientName: "Client", companyName: "APPLUX", invoiceNumber: "FAC-2026-007", subject: "Rappel", htmlBody: "<p>Bonjour</p>", logoUrl: missing },
      locale: "fr",
    });
    const sent = await withInlineLogo(html, "not a url");
    expect(sent.attachments).toHaveLength(0);
    expect(sent.html).not.toContain(LOGO_START);
    expect(sent.html).not.toContain("<img");
    expect(sent.html).toContain("APPLUX");
  });
});

describe("I17 call-to-action readable after a click", () => {
  it("keeps the button text white in every link state", () => {
    // 18 Dec 2026: checked on an e-mail that really has a button (the reminder had none, so the old check proved little).
    const html = getQuoteEmailTemplate({
      messageBody: "Bonjour",
      subject: "Devis DEV-2026-001",
      company: { companyName: "APPLUX", ownerName: "", address: "", phone: "", email: "", vatNumber: "", logoUrl: null },
      client: { fullName: "Client", companyName: null, email: "c@test.lu" },
      quote: { quoteNumber: "DEV-2026-001", date: "17/12/2026", totalIncludingTax: "1 170,00 €", validityDays: 30 },
      locale: "fr",
      signLinkUrl: "https://example.test/sign/abc",
    });
    for (const state of ["link", "visited", "hover", "active"]) {
      expect(html).toMatch(new RegExp(`a\\.cta-button:${state}[^{]*\\{[^}]*color:\\s*#ffffff !important`, "i"));
    }
    const anchor = html.match(/<a [^>]*class="cta-button"[^>]*>/)?.[0] ?? "";
    expect(anchor).toMatch(/[;"]color:#ffffff;/);
    expect(anchor).not.toContain("!important");
    expect(html).toMatch(/<span style="color:#ffffff;[^"]*">Consulter et signer le devis<\/span>/);
  });
});

describe("I16 follow-up: PDF logo read from storage", () => {
  it("embeds the stored logo (even an SVG) as a PNG, and renders it in a PDF", async () => {
    const { pdfLogoSource, PdfLogo } = await import("@/lib/pdf/PdfLogo");
    const source = await pdfLogoSource(URL_OF_KEY);
    expect(typeof source).toBe("object");
    const { data, format } = source as { data: Buffer; format: string };
    expect(format).toBe("png");
    expect((await sharp(data).metadata()).format).toBe("png");

    const React = await import("react");
    const { Document, Page, renderToBuffer } = await import("@react-pdf/renderer");
    const pdf = await renderToBuffer(
      React.createElement(Document, null, React.createElement(Page, null, React.createElement(PdfLogo, { logoUrl: URL_OF_KEY, companyName: "APPLUX" })))
    );
    expect(pdf.toString("latin1")).toMatch(/\/Subtype\s*\/Image/);
  });

  it("falls back to the URL when the logo cannot be read", async () => {
    const { pdfLogoSource } = await import("@/lib/pdf/PdfLogo");
    const missing = `https://${BUCKET}.s3.eu-west-3.amazonaws.com/companies/c1/logos/missing.png`;
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    expect(await pdfLogoSource(missing)).toBe(missing);
  });
});
