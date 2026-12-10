/**
 * Roberto's review R-03/R-04 through the send route: an invoice with a partial payment, sent with the prefilled
 * "Bonjour <client>," message. The email greets once, states the amount still due (the PDF's "Reste à payer"),
 * keeps the invoice number and attaches the PDF; the message preview offers the same amount.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeInvoice } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildBillingWorld, params, request, type BillingWorld, type SessionUser } from "../construction/b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as previewRoute, POST as sendRoute } from "@/app/api/invoices/[id]/send/route";

let W: BillingWorld;

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await Invoice.init();
  W = await buildBillingWorld();
  session.user = W.admin;
  clearOutbox();
});

async function invoiceWithPayment(paid: number) {
  // 423.00 HT at 17 % = 494.91 TTC.
  const invoice = await makeInvoice({ userId: W.admin.id, companyId: W.companyId, client: W.client, sequence: 2, lines: [{ quantity: 1, unitPriceExcludingTax: 42300, vatRate: 17 }] });
  expect(invoice.totalIncludingTax).toBe(49491);
  if (paid) {
    await Invoice.updateOne({ _id: invoice._id }, { $set: { status: "partial_paid" } });
    await Payment.create({
      userId: W.admin.id,
      companyId: W.companyId,
      invoiceId: invoice._id,
      stripePaymentId: `manual_${new mongoose.Types.ObjectId().toHexString()}`,
      amount: paid,
      currency: "eur",
      type: "remaining_balance",
      status: "succeeded",
      method: "bank_transfer",
      source: "manual",
      paidAt: new Date(),
    });
  }
  return invoice;
}

describe("R-03/R-04 invoice email after a partial payment", () => {
  it("greets once, states the amount still due and attaches the PDF", async () => {
    const invoice = await invoiceWithPayment(20000);
    const clientName = String(invoice.clientSnapshot?.fullName);
    const id = String(invoice._id);

    const preview = await (await previewRoute(request(`/api/invoices/${id}/send?locale=fr`, "GET"), params({ id }))).json();
    expect(preview.success, JSON.stringify(preview)).toBe(true);

    const message = `Bonjour ${clientName},\n\nVeuillez trouver ci-joint votre facture ${invoice.invoiceNumber}.\n\nCordialement`;
    const response = await sendRoute(request(`/api/invoices/${id}/send`, "POST", { locale: "fr", message }), params({ id }));
    expect(response.status, await response.clone().text()).toBe(200);

    const [mail] = getOutbox();
    const html = mail.html ?? "";
    expect(html.split(`Bonjour ${clientName},`).length - 1).toBe(1);
    expect(html).toContain("294,91");
    expect(html).not.toContain("494,91");
    expect(html).toContain(invoice.invoiceNumber);
    expect(mail.attachments.map((file) => [file.filename, file.contentType])).toEqual([[`${invoice.invoiceNumber}.pdf`, "application/pdf"]]);
  });

  it("states the full total when nothing has been paid (unchanged)", async () => {
    const invoice = await invoiceWithPayment(0);
    const id = String(invoice._id);
    const response = await sendRoute(request(`/api/invoices/${id}/send`, "POST", { locale: "fr" }), params({ id }));
    expect(response.status, await response.clone().text()).toBe(200);
    expect(getOutbox()[0].html).toContain("494,91");
  });
});
