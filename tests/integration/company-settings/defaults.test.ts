/**
 * M02/B6: company defaults applied server-side, document texts on PDFs, email templates on send.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import CompanySettings from "@/db/models/CompanySettings";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import { getCompanySettingsView, updateCompanySettingsSections } from "@/db/repository/company-settings";
import { buildPdfExtras } from "@/lib/custom-fields/pdf-server";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { seedTenant, type SessionUser, type Tenant } from "@/tests/integration/custom-fields/helpers";
import { makeClient, makeQuote } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const DAY = 24 * 60 * 60 * 1000;

function jsonRequest(url: string, method: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  });
}

async function configure(tenant: Tenant) {
  const result = await updateCompanySettingsSections({
    companyId: tenant.companyId,
    userId: tenant.admin.id,
    payload: {
      defaults: {
        paymentTermsDays: 45,
        quoteValidityDays: 15,
        defaultVatRate: 8,
        paymentTermsText: { en: "Payment within 45 days", fr: "Paiement à 45 jours" },
      },
      documentTexts: {
        legalMentions: { fr: "RCS Luxembourg B123456" },
        termsAndConditions: { fr: "CGV disponibles sur demande" },
        quoteFooter: { fr: "Merci de votre confiance" },
        invoiceFooter: { fr: "IBAN LU00 0000" },
        quoteIntro: { fr: "Suite à notre visite" },
      },
      emailTemplates: {
        quoteSend: {
          subject: { fr: "Votre devis {{documentNumber}} – {{companyName}}" },
          body: { fr: "Bonjour {{clientName}},\nVoici le devis de {{amount}}." },
        },
      },
    },
  });
  expect(result.success).toBe(true);
}

let tenant: Tenant;
let client: Awaited<ReturnType<typeof makeClient>>;

beforeAll(async () => {
  await startMongo();
  await Promise.all([Quote.init(), Invoice.init(), CompanySettings.init()]);
}, 120_000);

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  clearOutbox();
  tenant = await seedTenant("Alpha");
  client = await makeClient({ userId: tenant.admin.id, companyId: tenant.companyId, email: "client@example.test" } as never);
  session.user = tenant.admin;
});

describe("defaults on new documents", () => {
  const quoteBody = () => ({
    clientId: String(client._id),
    lineItems: [{ name: "Pose", quantity: 1, unitPriceExcludingTax: 10000, vatRate: 8 }],
  });

  it("a new quote gets the payment terms (request locale) and validity defaults", async () => {
    await configure(tenant);
    const { POST } = await import("@/app/api/quotes/route");

    const fr = await POST(jsonRequest("/api/quotes", "POST", quoteBody(), { "accept-language": "fr-FR" }));
    expect(fr.status).toBe(201);
    const frQuote = (await fr.json()).data;
    expect(frQuote.paymentTerms).toBe("Paiement à 45 jours");
    expect(frQuote.validityDays).toBe(15);

    const en = await POST(jsonRequest("/api/quotes", "POST", { ...quoteBody(), locale: "en" }));
    expect((await en.json()).data.paymentTerms).toBe("Payment within 45 days");
  });

  it("explicit values win, including an explicitly empty payment terms", async () => {
    await configure(tenant);
    const { POST } = await import("@/app/api/quotes/route");
    const response = await POST(jsonRequest("/api/quotes", "POST", { ...quoteBody(), paymentTerms: "", validityDays: 60 }));
    const quote = (await response.json()).data;
    expect(quote.paymentTerms).toBeNull();
    expect(quote.validityDays).toBe(60);
  });

  it("without company settings the legacy defaults stay (no terms, 30 days)", async () => {
    const { POST } = await import("@/app/api/quotes/route");
    const quote = (await (await POST(jsonRequest("/api/quotes", "POST", quoteBody()))).json()).data;
    expect(quote.paymentTerms).toBeNull();
    expect(quote.validityDays).toBe(30);
  });

  it("a new invoice without a due date gets date + paymentTermsDays (45); a sent due date wins", async () => {
    await configure(tenant);
    const { POST } = await import("@/app/api/invoices/route");
    const body = {
      clientId: String(client._id),
      subject: "Travaux",
      date: "2026-12-01",
      lineItems: [{ name: "Pose", quantity: 1, unitPriceExcludingTax: 10000, vatRate: 8 }],
    };

    const created = await POST(jsonRequest("/api/invoices", "POST", body));
    expect(created.status).toBe(201);
    const stored = await Invoice.findOne({ _id: (await created.json()).data._id, companyId: tenant.companyId }).lean();
    expect(new Date(stored!.dueDate!).getTime() - new Date(stored!.date).getTime()).toBe(45 * DAY);

    const explicit = await POST(jsonRequest("/api/invoices", "POST", { ...body, dueDate: "2027-01-10" }));
    const explicitStored = await Invoice.findOne({ _id: (await explicit.json()).data._id, companyId: tenant.companyId }).lean();
    expect(new Date(explicitStored!.dueDate!).toISOString().slice(0, 10)).toBe("2027-01-10");
  });
});

describe("document texts on PDFs", () => {
  it("quote extras carry legal mentions + terms, footer and intro in the document locale", async () => {
    await configure(tenant);
    // Report v3 I27: a quote prints its terms (CGV) in their own section, after the legal mentions.
    expect(await buildPdfExtras({ companyId: tenant.companyId, entity: "quote", locale: "fr" })).toEqual({
      legalMentions: "RCS Luxembourg B123456",
      termsText: "CGV disponibles sur demande",
      footerText: "Merci de votre confiance",
      introText: "Suite à notre visite",
    });
    expect(await buildPdfExtras({ companyId: tenant.companyId, entity: "invoice", locale: "fr" })).toEqual({
      legalMentions: "RCS Luxembourg B123456\n\nCGV disponibles sur demande",
      footerText: "IBAN LU00 0000",
    });
    expect(await buildPdfExtras({ companyId: tenant.companyId, entity: "invoice", locale: "en" })).toEqual({});
  });

  it("GET /api/quotes/[id]/pdf still renders (200 application/pdf) with the texts", async () => {
    await configure(tenant);
    const quote = await makeQuote({ userId: tenant.admin.id, companyId: tenant.companyId, client, sequence: 1 });
    const { GET } = await import("@/app/api/quotes/[id]/pdf/route");
    const response = await GET(new NextRequest(`http://localhost/api/quotes/${quote._id}/pdf?locale=fr`), {
      params: Promise.resolve({ id: String(quote._id) }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/pdf");
  });
});

describe("email templates", () => {
  it("quote send uses the FR company subject/body when the request leaves them empty; the sign link stays", async () => {
    await configure(tenant);
    const quote = await makeQuote({ userId: tenant.admin.id, companyId: tenant.companyId, client, sequence: 1 });
    const { POST } = await import("@/app/api/quotes/[id]/send/route");

    const response = await POST(jsonRequest(`/api/quotes/${quote._id}/send`, "POST", { email: "client@example.test", locale: "fr", subject: "", message: "" }), {
      params: Promise.resolve({ id: String(quote._id) }),
    });
    expect(response.status, await response.clone().text()).toBe(200);

    const [mail] = getOutbox();
    // Every company has a profile (created with the company, or on first read), so {{companyName}} is the company name.
    expect(mail.subject).toBe("Votre devis DEV-2026-001 – Alpha");
    const stored = await Quote.findOne({ _id: quote._id, companyId: tenant.companyId }).select("signatureToken").lean();
    expect(String(mail.text)).toContain("Bonjour");
    expect(String(mail.text)).toContain(String(stored?.signatureToken));
    expect(String(mail.html)).not.toContain("<script>");
  });

  it("a subject typed by the user wins; EN without a template keeps the default subject", async () => {
    await configure(tenant);
    const quote = await makeQuote({ userId: tenant.admin.id, companyId: tenant.companyId, client, sequence: 1 });
    const { POST } = await import("@/app/api/quotes/[id]/send/route");
    const params = { params: Promise.resolve({ id: String(quote._id) }) };

    await POST(jsonRequest(`/api/quotes/${quote._id}/send`, "POST", { locale: "fr", subject: "Mon objet {{documentNumber}}", message: "Texte" }), params);
    await POST(jsonRequest(`/api/quotes/${quote._id}/send`, "POST", { locale: "en" }), params);

    const [typed, english] = getOutbox();
    expect(typed.subject).toBe("Mon objet DEV-2026-001");
    expect(english.subject).not.toContain("Votre devis");
  });
});

describe("repository", () => {
  it("partial updates keep the other fields, are audited, and reject a default VAT outside the allowed rates", async () => {
    await configure(tenant);
    const updated = await updateCompanySettingsSections({
      companyId: tenant.companyId,
      userId: tenant.admin.id,
      payload: { defaults: { paymentTermsDays: 60 } },
    });
    expect(updated.success && updated.data.defaults).toMatchObject({ paymentTermsDays: 60, defaultVatRate: 8, quoteValidityDays: 15 });

    const refused = await updateCompanySettingsSections({
      companyId: tenant.companyId,
      userId: tenant.admin.id,
      payload: { defaults: { allowedVatRates: [0, 17] } },
    });
    expect(refused).toMatchObject({ success: false, status: 400, field: "defaults.defaultVatRate" });

    const audit = await AuditLog.find({ companyId: tenant.companyId, entityType: "companySettings", fieldName: "defaults.paymentTermsDays" })
      .sort({ _id: 1 })
      .lean();
    expect(audit.map((entry) => [entry.oldValue, entry.newValue])).toEqual([[30, 45], [45, 60]]);
  });

  it("settings are per company", async () => {
    await configure(tenant);
    const other = await seedTenant("Beta");
    const view = await getCompanySettingsView(other.companyId);
    expect(view.defaults.paymentTermsDays).toBe(30);
    expect(view.documentTexts.legalMentions).toEqual({ en: null, fr: null });
    expect(await CompanySettings.countDocuments({ companyId: new mongoose.Types.ObjectId(String(other.companyId)) })).toBe(1);
  });
});
