/**
 * M07/T8 regression: the STANDARD invoice paths the client already uses are unchanged by M07.
 *  - Standard invoice PDF through the real read path (renderInvoicePdf, shared by GET /api/invoices/[id]/pdf and the
 *    share link): b5-standard-invoice-pdf.test.ts pins the template bytes; this test pins what M07 added around it.
 *    A legacy invoice without the invoiceKind field, the same invoice with invoiceKind "standard", and the same one
 *    linked to a project render byte-identical PDFs (no project-billing block, the payment link kept), and the route
 *    serves that PDF. Control: the same document as a progress invoice renders differently (the check can fail).
 *  - Deposit payment link (Stripe mocked): GET /api/pay/[token] exposes the deposit computed by the Invoice hook
 *    (depositPercentage 30 %), POST type "deposit" opens a Stripe Checkout session for exactly that amount with the
 *    invoice_token metadata and the connected account transfer, and POST /api/pay/[token]/confirm records a deposit
 *    Payment and moves the invoice to partial_paid; a project-linked standard invoice behaves the same.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import StripeConnect from "@/db/models/StripeConnect";
import { renderInvoicePdf } from "@/lib/pdf/render-invoice";
import { makeClient, makeCompany, makeInvoice, makeProject, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { extractPdfText } from "@/tests/setup/pdf-text";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };
const stripeMock = vi.hoisted(() => ({ create: vi.fn(), retrieve: vi.fn() }));
vi.mock("@/lib/stripe", () => ({
  stripe: { checkout: { sessions: { create: stripeMock.create, retrieve: stripeMock.retrieve } } },
  getStripe: () => ({ checkout: { sessions: { create: stripeMock.create, retrieve: stripeMock.retrieve } } }),
}));
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "no session" });
  return { default: getMe, useMe: getMe };
});

const { GET: invoicePdfRoute } = await import("@/app/api/invoices/[id]/pdf/route");
const payRoute = await import("@/app/api/pay/[token]/route");
const confirmRoute = await import("@/app/api/pay/[token]/confirm/route");

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "http://localhost";
const TOKEN = "m07-t8-deposit-token-0123456789abcdef0123456789";
const ACCOUNT = "acct_m07_t8";
let W: { companyId: mongoose.Types.ObjectId; ownerId: mongoose.Types.ObjectId; invoiceId: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; tenant: { companyId: mongoose.Types.ObjectId; companyUserIds: mongoose.Types.ObjectId[] } };

const tokenParams = () => ({ params: Promise.resolve({ token: TOKEN }) });
const json = (url: string, body: unknown) =>
  new NextRequest(new URL(url, "http://localhost"), { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const render = async () => {
  const rendered = await renderInvoicePdf({ tenant: W.tenant, companyId: String(W.companyId), invoiceId: String(W.invoiceId), locale: "fr", appUrl: APP_URL });
  expect(rendered).not.toBeNull();
  return rendered!.buffer;
};

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  stripeMock.create.mockReset();
  stripeMock.retrieve.mockReset();
  const company = await makeCompany({ name: "M07 T8 Standard" });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  await setCompanyOwner(company._id, owner._id);
  const client = await makeClient({ userId: owner._id, companyId: company._id, fullName: "Client standard T8", email: "client-standard@m07-t8.test" });
  const project = await makeProject({ companyId: company._id, createdBy: owner._id, clientId: client._id, number: "PRJ-2026-088", status: "in_progress" });
  const invoice = await makeInvoice({ userId: owner._id, companyId: company._id, client, sequence: 1, paymentToken: TOKEN });
  // A 30 % deposit, set like the invoice form does (the Invoice validate hook computes depositAmount on save).
  const doc = await Invoice.findOne({ _id: invoice._id, companyId: company._id });
  doc!.set("depositPercentage", 30);
  doc!.set("paymentTokenExpiry", new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  await doc!.save();
  await StripeConnect.create({ userId: owner._id, companyId: company._id, stripeAccountId: ACCOUNT, chargesEnabled: true });
  W = { companyId: company._id, ownerId: owner._id, invoiceId: invoice._id, projectId: project._id, tenant: { companyId: company._id, companyUserIds: [owner._id] } };
  session.user = { id: String(owner._id), name: "Owner", email: "owner@m07-t8-standard.test", role: "administrator", companyId: String(company._id) };
});

describe("T8: standard invoice PDF through the read path is unchanged by M07", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("legacy (no invoiceKind), standard and project-linked standard invoices render byte-identical PDFs without a billing block", async () => {
    await Invoice.collection.updateOne({ _id: W.invoiceId }, { $unset: { invoiceKind: "" } });
    const legacy = await render();
    await Invoice.collection.updateOne({ _id: W.invoiceId }, { $set: { invoiceKind: "standard" } });
    const standard = await render();
    await Invoice.collection.updateOne({ _id: W.invoiceId }, { $set: { projectId: W.projectId } });
    const linked = await render();
    expect(standard.equals(legacy)).toBe(true);
    expect(linked.equals(legacy)).toBe(true);
    const text = (await extractPdfText(linked)).join(" ");
    expect(text).not.toContain("Total du marché");
    expect(text).not.toContain("Situation de travaux");

    // Control: the same document as a progress invoice gets the project-billing layout (the comparison can fail).
    await Invoice.collection.updateOne(
      { _id: W.invoiceId },
      { $set: { invoiceKind: "progress", progressLines: [], billingSnapshot: { projectNumber: "PRJ-2026-088", projectName: "T8", sequence: 1, contractOriginal: 100000, amendmentsTotal: 0, contractTotal: 100000, invoicedToDate: 50000, remainingToInvoice: 50000, workBilled: 50000 } } }
    );
    const progress = await render();
    expect(progress.equals(legacy)).toBe(false);
    expect((await extractPdfText(progress)).join(" ")).toContain("Total du marché");
  });

  it("GET /api/invoices/[id]/pdf serves the same standard PDF", async () => {
    await Invoice.collection.updateOne({ _id: W.invoiceId }, { $set: { projectId: W.projectId } });
    const expected = await render();
    const response = await invoicePdfRoute(new NextRequest(new URL("/api/invoices/" + String(W.invoiceId) + "/pdf?locale=fr", "http://localhost")), { params: Promise.resolve({ id: String(W.invoiceId) }) });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await response.arrayBuffer()).equals(expected)).toBe(true);
  });
});

describe("T8: the deposit payment link of a standard invoice is unchanged by M07 (Stripe mocked)", () => {
  for (const linked of [false, true]) {
    it((linked ? "project-linked" : "plain") + " standard invoice: deposit amount, checkout session for it, confirmation records a deposit payment", async () => {
      if (linked) await Invoice.collection.updateOne({ _id: W.invoiceId }, { $set: { projectId: W.projectId, invoiceKind: "standard" } });
      const stored = await Invoice.findOne({ _id: W.invoiceId, companyId: W.companyId }).lean<{ totalIncludingTax: number; depositAmount: number }>();
      const deposit = Math.round(stored!.totalIncludingTax * 0.3);
      expect(stored!.depositAmount).toBe(deposit);

      const info = await (await payRoute.GET(new NextRequest(new URL("/api/pay/" + TOKEN, "http://localhost")), tokenParams())).json();
      expect(info.data).toMatchObject({ invoiceId: String(W.invoiceId), totalAmount: stored!.totalIncludingTax, depositAmount: deposit, totalPaid: 0, canPay: true });

      stripeMock.create.mockResolvedValue({ id: "cs_m07_t8", url: "https://checkout.stripe.test/cs_m07_t8" });
      const checkout = await payRoute.POST(json("/api/pay/" + TOKEN, { type: "deposit", locale: "fr" }), tokenParams());
      expect(checkout.status).toBe(200);
      expect((await checkout.json()).checkoutUrl).toBe("https://checkout.stripe.test/cs_m07_t8");
      expect(stripeMock.create).toHaveBeenCalledTimes(1);
      const [params] = stripeMock.create.mock.calls[0] as [Record<string, any>]; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(params.mode).toBe("payment");
      expect(params.line_items[0].price_data).toMatchObject({ currency: "eur", unit_amount: deposit });
      expect(params.metadata).toEqual({ invoiceId: String(W.invoiceId), paymentType: "deposit", paymentSource: "invoice_token", paymentToken: TOKEN, companyId: String(W.companyId) });
      expect(params.payment_intent_data.transfer_data).toEqual({ destination: ACCOUNT });

      stripeMock.retrieve.mockResolvedValue({
        id: "cs_m07_t8",
        payment_status: "paid",
        metadata: params.metadata,
        amount_total: deposit,
        currency: "eur",
        payment_intent: "pi_m07_t8_" + String(linked),
        payment_method_types: ["card"],
      });
      const confirmed = await confirmRoute.POST(json("/api/pay/" + TOKEN + "/confirm", { sessionId: "cs_m07_t8" }), tokenParams());
      expect(confirmed.status).toBe(200);
      const payments = await Payment.find({ invoiceId: W.invoiceId, companyId: W.companyId }).lean<Array<{ type: string; amount: number; status: string }>>();
      expect(payments.map((row) => [row.type, row.amount, row.status])).toEqual([["deposit", deposit, "succeeded"]]);
      const after = await Invoice.findOne({ _id: W.invoiceId, companyId: W.companyId }).lean<{ status: string; paymentToken?: string | null }>();
      expect(after!.status).toBe("partial_paid");
      expect(after!.paymentToken).toBe(TOKEN);
      const again = await (await payRoute.GET(new NextRequest(new URL("/api/pay/" + TOKEN, "http://localhost")), tokenParams())).json();
      expect(again.data).toMatchObject({ totalPaid: deposit, remainingAmount: stored!.totalIncludingTax - deposit, canPay: true });
    });
  }
});
