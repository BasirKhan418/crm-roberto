/**
 * Client report 18 Dec 2026 — I16 (logo broken in e-mails) and I17 (button label unreadable).
 *
 * Criteria of the report: the logo is visible in every ROBY-HUB e-mail (quote, amendment, invoice, reminder…) in
 * Outlook, Gmail and on a phone; the button is readable before and after a click. What can be proven without a mail
 * app, for EVERY e-mail the application sends (read from the in-memory outbox, i.e. what is really handed to SMTP):
 *  - the logo is an inline attachment (Content-ID) drawn by <img src="cid:…"> with a real width and height, never a
 *    remote URL; without a readable logo there is no <img> at all and the company name is there as text;
 *  - a button is the shared one (emails/shared/button): white on the link AND on the inner span, written without
 *    `!important` (Outlook drops such inline declarations), with the :visited rule in the <style> block.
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

const profileLogo: { url: string | null } = { url: null };
vi.mock("@/db/models/CompanyProfile", () => ({
  default: { findOne: () => ({ select: () => ({ lean: async () => (profileLogo.url ? { logoUrl: profileLogo.url } : null) }) }) },
}));

import { SendForgotPasswordEmail } from "@/emails/auth/forgotEmail";
import { sendInvitationEmail } from "@/emails/auth/sendInvitationEmail";
import { sendWelcomeEmail } from "@/emails/auth/sendWelcomeEmail";
import { sendOtpEmail } from "@/emails/auth/verifyEmail";
import { sendPlatformEmail } from "@/emails/platform/platformEmails";
import { emailButton, emailButtonCss } from "@/emails/shared/button";
import {
  sendAbsenceReviewEmail,
  sendAmendmentEmail,
  sendAppointmentConfirmationEmail,
  sendCalendarReminder,
  sendClaimDocumentsEmail,
  sendClientReplyNotificationToAdmin,
  sendCompletionEmail,
  sendConstructionReminder,
  sendExternalDigestEmail,
  sendExternalInviteEmail,
  sendFormalNotice,
  sendInvoice,
  sendInvoiceProposalEmail,
  sendInvoiceReminder,
  sendLicenceEmail,
  sendPaymentReceipt,
  sendPortalAccessEmail,
  sendPurchaseOrder,
  sendQuoteEmail,
  sendQuoteRejectionNotification,
  sendRejectionReplyToClient,
  sendShareLink,
  sendSignedQuoteCopy,
  sendSignLink,
  sendVehicleReminderEmail,
} from "@/lib/email";
import { candidateStorageKeysOfLogoUrl, fitLogo, withInlineLogo, emailLogoImg } from "@/lib/email-logo";
import { clearOutbox, getOutbox, type OutboxMessage } from "@/lib/testing/outbox";
import { sendTicketEmailNotification } from "@/lib/tickets/email-notifications";

const BUCKET = "roby-test-bucket";
const KEY = "companies/c1/logos/2026/12/logo.svg";
const LOGO_URL = `https://${BUCKET}.s3.eu-west-3.amazonaws.com/${KEY}`;
const COMPANY = "Construction SA";
const PDF = Buffer.from("%PDF-1.4 test");
const URL = "https://app.example.lu/somewhere?a=1&b=2";
const DAY = new Date("2026-12-18T10:00:00Z");

/** One e-mail of the application: how to send it, whether it has a button, and whose logo it carries. */
type Case = { name: string; logo: "company" | "platform" | "both"; button: boolean; send: (logoUrl: string | null) => Promise<unknown> };

const CASES: Case[] = [
  {
    name: "quote (Devis)",
    logo: "company",
    button: true,
    send: (logoUrl) =>
      sendQuoteEmail({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, quoteNumber: "DEV-2026-016", quoteDate: DAY, totalIncludingTax: 25989673, validityDays: 90, signUrl: URL, locale: "fr", company: { companyName: COMPANY, logoUrl }, pdfBuffer: PDF }),
  },
  {
    name: "quote signing link",
    logo: "company",
    button: true,
    send: (logoUrl) => sendSignLink({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, quoteNumber: "DEV-2026-016", signUrl: URL, quoteDate: DAY, totalIncludingTax: 1000, validityDays: 30, locale: "fr", logoUrl, pdfBuffer: PDF }),
  },
  {
    name: "signed quote copy",
    logo: "company",
    button: false,
    send: (logoUrl) => sendSignedQuoteCopy({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, quoteNumber: "DEV-2026-016", signedAt: DAY, signerName: "Jean Dupont", locale: "fr", pdfBuffer: PDF, logoUrl }),
  },
  {
    name: "amendment (Avenant)",
    logo: "company",
    button: true,
    send: (logoUrl) => sendAmendmentEmail({ to: ["c@test.lu"], clientName: "Jean Dupont", companyName: COMPANY, amendmentNumber: "AVT-2026-001", projectName: "Toiture", totalInclTax: 11700, validUntil: DAY, url: URL, locale: "fr", pdfBuffer: PDF, logoUrl }),
  },
  {
    name: "invoice (Facture) with online payment",
    logo: "company",
    button: true,
    send: (logoUrl) => sendInvoice({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, invoiceNumber: "FAC-2026-001", paymentUrl: URL, amount: "680,06 €", includeOnlinePayment: true, locale: "fr", pdfBuffer: PDF, logoUrl }),
  },
  {
    name: "payment receipt",
    logo: "company",
    button: false,
    send: (logoUrl) =>
      sendPaymentReceipt({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, invoiceNumber: "FAC-2026-001", amount: "300,00 €", paymentMethod: "bank_transfer", paymentType: "partial" as never, paidAt: DAY, invoiceTotal: "680,06 €", totalPaid: "300,00 €", remainingAmount: "380,06 €", isFullyPaid: false, locale: "fr", logoUrl }),
  },
  {
    name: "reminder (Relance)",
    logo: "company",
    button: false,
    send: (logoUrl) => sendInvoiceReminder({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, invoiceNumber: "FAC-2026-001", subject: "Rappel – Facture FAC-2026-001", htmlBody: "Bonjour Jean Dupont,", locale: "fr", pdfBuffer: PDF, logoUrl }),
  },
  {
    name: "formal notice (Mise en demeure)",
    logo: "company",
    button: false,
    send: (logoUrl) => sendFormalNotice({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, invoiceNumber: "FAC-2026-001", subject: "Rappel – Mise en demeure", htmlBody: "Madame, Monsieur,", locale: "fr", pdfBuffer: PDF, legalNoticePdfBuffer: PDF, logoUrl }),
  },
  {
    name: "completion report request",
    logo: "company",
    button: true,
    send: (logoUrl) => sendCompletionEmail({ kind: "request", to: ["c@test.lu"], clientName: "Jean Dupont", companyName: COMPANY, projectName: "Toiture", completionDate: DAY, url: URL, expiresAt: DAY, locale: "fr", logoUrl }),
  },
  {
    name: "purchase order",
    logo: "company",
    button: false,
    send: (logoUrl) => sendPurchaseOrder({ to: ["s@test.lu"], supplierName: "Fournisseur", companyName: COMPANY, purchaseOrderNumber: "BC-2026-001", orderDate: DAY, locale: "fr", pdfBuffer: PDF, logoUrl }),
  },
  {
    name: "quote rejection notice",
    logo: "company",
    button: true,
    send: (logoUrl) => sendQuoteRejectionNotification({ to: "a@test.lu", adminName: "Olavo", companyName: COMPANY, quoteNumber: "DEV-2026-016", clientName: "Jean Dupont", rejectionComment: "Trop cher", quoteDetailUrl: URL, locale: "fr", logoUrl }),
  },
  {
    name: "reply to a client who refused a quote",
    logo: "company",
    button: true,
    send: (logoUrl) => sendRejectionReplyToClient({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, quoteNumber: "DEV-2026-016", messageBody: "Nous revenons vers vous.", quoteAdminUrl: URL, locale: "fr", logoUrl }),
  },
  {
    name: "client reply notice",
    logo: "company",
    button: true,
    send: (logoUrl) => sendClientReplyNotificationToAdmin({ to: "a@test.lu", adminName: "Olavo", companyName: COMPANY, clientName: "Jean Dupont", quoteNumber: "DEV-2026-016", messageBody: "D'accord.", quoteDetailUrl: URL, locale: "fr", logoUrl }),
  },
  {
    name: "calendar reminder",
    logo: "company",
    button: true,
    send: (logoUrl) => sendCalendarReminder({ to: "u@test.lu", recipientName: "Olavo", companyName: COMPANY, title: "Visite", when: "vendredi 18 décembre 2026 à 10:00", url: URL, locale: "fr", logoUrl }),
  },
  {
    name: "vehicle reminder",
    logo: "company",
    button: false,
    send: (logoUrl) => sendVehicleReminderEmail({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, plate: "AB 1234", vehicle: "Renault Clio", kind: "Contrôle technique", dueDate: "18/12/2026", locale: "fr", logoUrl }),
  },
  {
    name: "appointment confirmation",
    logo: "company",
    button: false,
    send: (logoUrl) => sendAppointmentConfirmationEmail({ to: "c@test.lu", clientName: "Jean Dupont", companyName: COMPANY, when: "vendredi 18 décembre 2026 à 10:00", vehicle: "AB 1234", locale: "fr", logoUrl }),
  },
  {
    name: "portal access",
    logo: "company",
    button: false,
    send: (logoUrl) => sendPortalAccessEmail({ to: "c@test.lu", kind: "customer", companyName: COMPANY, senderName: "Olavo", recipientName: "Jean Dupont", url: URL, expiresAt: "18 janvier 2027", locale: "fr", logoUrl }),
  },
  {
    name: "claim documents",
    logo: "company",
    button: false,
    send: (logoUrl) => sendClaimDocumentsEmail({ to: "i@test.lu", companyName: COMPANY, senderName: "Olavo", claimNumber: "SIN-2026-001", expiresAt: "18 janvier 2027", links: [{ label: "Rapport", url: URL }], locale: "fr", logoUrl }),
  },
  {
    name: "site reminder",
    logo: "company",
    button: true,
    send: (logoUrl) => sendConstructionReminder({ to: "u@test.lu", recipientName: "Olavo", companyName: COMPANY, title: "Départ chantier", body: "Demain 7 h", url: URL, locale: "fr", logoUrl }),
  },
  {
    name: "absence review",
    logo: "company",
    button: true,
    send: (logoUrl) => sendAbsenceReviewEmail({ to: "u@test.lu", recipientName: "Olavo", companyName: COMPANY, typeLabel: "Congé", period: "18/12 – 20/12", statusLabel: "Approuvée", url: URL, locale: "fr", logoUrl }),
  },
  {
    name: "share link",
    logo: "company",
    button: true,
    send: (logoUrl) => sendShareLink({ to: "c@test.lu", senderName: "Olavo", companyName: COMPANY, fileName: "FAC-2026-001.pdf", expiresAt: "18 janvier 2027", url: URL, locale: "fr", logoUrl }),
  },
  {
    name: "external invitation",
    logo: "company",
    button: true,
    send: (logoUrl) => sendExternalInviteEmail({ to: "x@test.lu", participantName: "Architecte", companyName: COMPANY, projectName: "Toiture", inviterName: "Olavo", url: URL, expiresAt: DAY, locale: "fr", logoUrl }),
  },
  {
    name: "external digest",
    logo: "company",
    button: false,
    send: (logoUrl) => sendExternalDigestEmail({ to: "x@test.lu", participantName: "Architecte", companyName: COMPANY, projectName: "Toiture", messages: [{ author: "Olavo", thread: "Général", excerpt: "Bonjour", at: DAY }], locale: "fr", logoUrl }),
  },
  {
    name: "invoice proposal",
    logo: "company",
    button: true,
    send: (logoUrl) => sendInvoiceProposalEmail({ to: "u@test.lu", recipientName: "Olavo", companyName: COMPANY, projectLabel: "PRJ-2026-003", stepLabel: "Acompte 30 %", plannedDate: "18/12/2026", link: URL, locale: "fr", logoUrl }),
  },
  {
    name: "team invitation",
    logo: "both",
    button: true,
    send: (logoUrl) => sendInvitationEmail({ email: "u@test.lu", invitationUrl: URL, role: "manager", companyName: COMPANY, companyLogoUrl: logoUrl ?? undefined, locale: "fr" }),
  },
  {
    name: "ticket notification",
    logo: "both",
    button: true,
    send: (logoUrl) => sendTicketEmailNotification({ to: "u@test.lu", action: "ticket_created", locale: "fr", companyName: COMPANY, companyLogoUrl: logoUrl, senderName: "Olavo", ticketTitle: "Question", ticketType: "accounting", status: "open", ticketUrl: URL }),
  },
  { name: "licence notice", logo: "platform", button: true, send: () => sendLicenceEmail({ to: "a@test.lu", recipientName: "Olavo", companyName: COMPANY, event: "renewal", date: "25/12/2026", link: URL, locale: "fr" }) },
  { name: "platform e-mail", logo: "platform", button: true, send: () => sendPlatformEmail({ to: "a@test.lu", locale: "fr", kind: "registration_approved", params: { name: "Olavo", company: COMPANY }, cta: { url: URL } }) },
  { name: "password reset", logo: "platform", button: true, send: () => SendForgotPasswordEmail({ email: "u@test.lu", otp: "123456", locale: "fr", resetUrl: URL }) },
  { name: "sign-in code", logo: "platform", button: false, send: () => sendOtpEmail({ email: "u@test.lu", otp: "123456", locale: "fr" }) },
  { name: "welcome", logo: "platform", button: true, send: () => sendWelcomeEmail({ email: "u@test.lu", name: "Olavo", locale: "fr" }) },
];

async function sent(run: () => Promise<unknown>): Promise<OutboxMessage> {
  clearOutbox();
  const result = (await run()) as { success?: boolean } | undefined;
  // The auth senders swallow their errors: a failed send must fail the test.
  if (result && typeof result === "object" && "success" in result) expect(result.success, JSON.stringify(result)).toBe(true);
  const outbox = getOutbox();
  expect(outbox).toHaveLength(1);
  return outbox[0];
}

const imgTags = (html: string) => html.match(/<img\b[^>]*>/gi) ?? [];
const cids = (message: OutboxMessage) => message.attachments.map((attachment) => attachment.cid).filter(Boolean);

function expectReadableButton(html: string) {
  const link = html.match(/<a\b[^>]*class="cta-button"[^>]*>/i)?.[0] ?? "";
  expect(link, "the shared button").not.toBe("");
  const style = link.match(/style="([^"]*)"/)?.[1] ?? "";
  expect(style).toMatch(/(?:^|;)color:#ffffff;/);
  expect(style).toContain("text-decoration:none");
  expect(style).not.toContain("!important");
  // The label is in a span that carries the white colour itself.
  const label = html.slice(html.indexOf(link) + link.length).match(/^<span style="([^"]*)">[^<]+<\/span><\/a>/);
  expect(label, "the label span").not.toBeNull();
  expect(label![1]).toMatch(/(?:^|;)color:#ffffff;/);
  expect(label![1]).not.toContain("!important");
  // The colour of the button is on the cell too, and Outlook gets its own shape.
  expect(html).toMatch(/<td bgcolor="#[0-9a-f]{6}"[^>]*>\s*<a\b[^>]*class="cta-button"/i);
  expect(html).toMatch(/<v:roundrect[^>]*fillcolor="#[0-9a-f]{6}"[\s\S]*?<center style="color:#ffffff;/i);
  // Every link state stays white where the <style> block is read (visited = "after a click").
  expect(html).toMatch(/a\.cta-button:visited[^{]*\{[^}]*color:#ffffff !important/);
  expect(html).toMatch(/\[data-ogsc\] a\.cta-button/);
  // No other hand-made button: a link with a background must be the shared one.
  for (const other of html.match(/<a\b[^>]*style="[^"]*background[^"]*"[^>]*>/gi) ?? []) expect(other).toContain('class="cta-button"');
}

beforeEach(async () => {
  vi.stubEnv("AWS_S3_BUCKET", BUCKET);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.lu");
  objects.set(KEY, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300"><rect width="900" height="300" fill="#0f766e"/></svg>'));
  profileLogo.url = null;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  objects.clear();
  clearOutbox();
});

describe("I16: every e-mail carries its logo inline", () => {
  it.each(CASES)("$name: inline logo with a real size, no remote image", async (entry) => {
    const message = await sent(() => entry.send(LOGO_URL));
    const html = message.html ?? "";
    const images = imgTags(html);
    expect(images.length).toBeGreaterThan(0);
    for (const tag of images) {
      // Never a remote (or bucket) URL: only inline attachments.
      expect(tag).toMatch(/src="cid:(company-logo|platform-logo)"/);
      // Outlook ignores max-width / max-height: the real size is written on the tag, 200 px wide at most.
      const width = Number(tag.match(/\swidth="(\d+)"/)?.[1]);
      const height = Number(tag.match(/\sheight="(\d+)"/)?.[1]);
      expect(width).toBeGreaterThan(0);
      expect(width).toBeLessThanOrEqual(200);
      expect(height).toBeGreaterThan(0);
      expect(tag).not.toContain("data-logo-box");
    }
    const expected = entry.logo === "both" ? ["company-logo", "platform-logo"] : [`${entry.logo}-logo`];
    for (const cid of expected) {
      expect(html).toContain(`src="cid:${cid}"`);
      expect(cids(message)).toContain(cid);
    }
    // Each inline image is attached once, as a PNG.
    expect(cids(message).sort()).toEqual([...expected].sort());
    for (const attachment of message.attachments.filter((item) => item.cid)) expect(attachment.contentType).toBe("image/png");
  });

  it.each(CASES.filter((entry) => entry.logo !== "platform"))("$name: no logo → no image at all, the company name as text", async (entry) => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    for (const logoUrl of [null, `https://${BUCKET}.s3.eu-west-3.amazonaws.com/companies/c1/logos/missing.png`]) {
      const message = await sent(() => entry.send(logoUrl));
      const html = message.html ?? "";
      expect(html).not.toContain("cid:company-logo");
      expect(cids(message)).not.toContain("company-logo");
      expect(html).not.toMatch(/<img[^>]+src="https?:/);
      expect(html).toContain(COMPANY);
    }
  });

  it("uses the company profile's logo when the sender only knows the company", async () => {
    profileLogo.url = LOGO_URL;
    const message = await sent(() => sendShareLink({ to: "c@test.lu", senderName: "Olavo", companyName: COMPANY, companyId: "64b000000000000000000001", fileName: "a.pdf", expiresAt: "demain", url: URL, locale: "fr" }));
    expect(cids(message)).toEqual(["company-logo"]);
    expect(message.html).toMatch(/<img src="cid:company-logo"[^>]* width="180" height="60"/);
  });

  it("downscales a very large logo instead of dropping it", async () => {
    const big = await sharp({ create: { width: 2500, height: 2000, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png({ compressionLevel: 0 }).toBuffer();
    expect(big.length).toBeGreaterThan(5 * 1024 * 1024); // above the former 5 MB limit
    objects.set(KEY, big);
    const { html, attachments } = await withInlineLogo(emailLogoImg("Logo", "display:block;"), LOGO_URL);
    expect(attachments).toHaveLength(1);
    const meta = await sharp(attachments[0].content).metadata();
    expect(meta.width).toBeLessThanOrEqual(400);
    expect(meta.height).toBeLessThanOrEqual(160);
    expect(html).toMatch(/ width="75" height="60"/);
  });

  it("falls back to the company name for a file that is not a readable image (e.g. HEIC without a decoder)", async () => {
    objects.set(KEY, Buffer.from("ftypheic not an image the server can decode"));
    const message = await sent(() => sendShareLink({ to: "c@test.lu", senderName: "Olavo", companyName: COMPANY, fileName: "a.pdf", expiresAt: "demain", url: URL, locale: "fr", logoUrl: LOGO_URL }));
    expect(imgTags(message.html ?? "")).toHaveLength(0);
    expect(message.attachments).toHaveLength(0);
    expect(message.html).toContain(COMPANY);
  });

  it("finds the stored object behind the app's own asset route and behind another bucket's URL", async () => {
    expect(candidateStorageKeysOfLogoUrl(`/api/public/asset/${KEY}`)).toEqual([KEY]);
    expect(candidateStorageKeysOfLogoUrl(`https://app.example.lu/api/public/asset/${KEY}`)).toEqual([KEY]);
    expect(candidateStorageKeysOfLogoUrl(`https://old-bucket.s3.eu-west-3.amazonaws.com/${KEY}`)).toEqual([KEY]);
    expect(candidateStorageKeysOfLogoUrl(`https://s3.eu-west-3.amazonaws.com/old-bucket/${KEY}`)).toContain(KEY);
    expect(candidateStorageKeysOfLogoUrl("https://cdn.example.com/../../etc/passwd")).toEqual([]);
    // A logo saved under another bucket's URL is read from our storage, with no network call.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const sentLogo = await withInlineLogo(emailLogoImg("Logo", ""), `https://old-bucket.s3.eu-west-3.amazonaws.com/${KEY}`);
    expect(sentLogo.attachments).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps the ratio and never enlarges a logo", () => {
    expect(fitLogo({ width: 400, height: 133 }, { width: 180, height: 60 })).toEqual({ width: 180, height: 60 });
    expect(fitLogo({ width: 100, height: 400 }, { width: 180, height: 60 })).toEqual({ width: 15, height: 60 });
    expect(fitLogo({ width: 90, height: 30 }, { width: 180, height: 60 })).toEqual({ width: 90, height: 30 });
    // The box itself is never wider than 200 px.
    expect(emailLogoImg("Logo", "", { width: 600, height: 80 })).toContain('data-logo-box="200x80"');
  });
});

describe("I17: the button is readable before and after a click", () => {
  it.each(CASES.filter((entry) => entry.button))("$name", async (entry) => {
    const message = await sent(() => entry.send(LOGO_URL));
    expectReadableButton(message.html ?? "");
  });

  it("no e-mail without a button contains a hand-made one", async () => {
    for (const entry of CASES.filter((item) => !item.button)) {
      const message = await sent(() => entry.send(LOGO_URL));
      expect(message.html, entry.name).not.toMatch(/<a\b[^>]*style="[^"]*background/i);
    }
  });

  it("builds one button: white label twice, no !important inline, escaped label and link", () => {
    const html = emailButton({ href: 'https://x.test/?a=1&b="2"', label: "Consulter & signer <le devis>", background: "#0f172a", radius: 999 });
    expect(html).toContain('href="https://x.test/?a=1&amp;b=&quot;2&quot;"');
    expect(html).toContain("Consulter &amp; signer &lt;le devis&gt;");
    const inline = [...html.matchAll(/style="([^"]*)"/g)].map((match) => match[1]).join(" ");
    expect(inline).not.toContain("!important");
    expect(html.match(/color:#ffffff/g)?.length).toBeGreaterThanOrEqual(3); // Outlook shape, link, span
    expect(html).toContain('arcsize="50%"');
    const css = emailButtonCss();
    for (const state of [":link", ":visited", ":hover", ":active"]) expect(css).toContain(`a.cta-button${state}`);
    expect(css).toContain("a.cta-button span");
  });
});

describe("Client report 18 Dec 2026 I14: the payment link of a reminder is a real link", () => {
  it("wraps URLs of an escaped message in <a>, keeping trailing punctuation outside", async () => {
    const { linkifyEscapedText } = await import("@/lib/email");
    const html = linkifyEscapedText("Réglez ici : http://localhost:3100/pay/abc-123. Merci &amp; bonne journée");
    expect(html).toContain('<a href="http://localhost:3100/pay/abc-123" ');
    expect(html).toContain(">http://localhost:3100/pay/abc-123</a>. Merci &amp; bonne journée");
    expect(linkifyEscapedText("Pas de lien.")).toBe("Pas de lien.");
  });
});
