/**
 * M01/B2: every create path of a legacy model stamps the record's companyId.
 * Session routes take it from the session; public-token / webhook / background flows copy it
 * from the parent record (quote / invoice); the model plugin resolves it from the owner user.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import type Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import Invoice from "@/db/models/Invoice";
import Notification from "@/db/models/Notification";
import Payment from "@/db/models/Payment";
import Quote from "@/db/models/Quote";
import QuoteSequence from "@/db/models/QuoteSequence";
import QuoteSignature from "@/db/models/QuoteSignature";
import ReminderLog from "@/db/models/ReminderLog";
import ReminderSettings from "@/db/models/ReminderSettings";
import { createActivityLog } from "@/db/repository/activity";
import { createAttachment } from "@/db/repository/attachment";
import { createCatalogueItem } from "@/db/repository/catalogue";
import { createClient } from "@/db/repository/client";
import { createInteraction } from "@/db/repository/interaction";
import { createNote } from "@/db/repository/note";
import { createQuote, duplicateQuoteById } from "@/db/repository/quote";
import { createSupplier } from "@/db/repository/supplier";
import { createCompanyProfile } from "@/db/repository/cprofile";
import CompanyProfile from "@/db/models/CompanyProfile";
import { finalizeStripeInvoiceCheckoutSession } from "@/lib/payments/finalizeStripeInvoiceCheckoutSession";
import { duplicateInvoiceForRecurrence, type RecurrenceInvoiceLike } from "@/lib/recurrence/core";
import { makeClient, makeCompany, makeInvoice, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () =>
    session.user
      ? { success: true, message: "ok", user: session.user }
      : { success: false, message: "Unauthorized" };
  return { default: getMe, useMe: getMe };
});

let companyA: mongoose.Types.ObjectId;
let companyB: mongoose.Types.ObjectId;
let ownerA: SessionUser;
let managerA: SessionUser;
let ownerB: SessionUser;

async function seedCompany(name: string) {
  const company = await makeCompany({ name });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  const manager = await makeUser({ companyId: company._id, role: "manager" });
  await setCompanyOwner(company._id, owner._id);
  const asSession = (user: { _id: mongoose.Types.ObjectId; name: string; email: string; role: string }): SessionUser => ({
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    companyId: String(company._id),
  });
  return { companyId: company._id as mongoose.Types.ObjectId, owner: asSession(owner), manager: asSession(manager) };
}

function jsonRequest(url: string, body: unknown) {
  return new NextRequest(new URL(url, "http://localhost:3100"), {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

beforeAll(async () => {
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  session.user = null;
  const a = await seedCompany("Alpha Write");
  const b = await seedCompany("Beta Write");
  companyA = a.companyId;
  companyB = b.companyId;
  ownerA = a.owner;
  managerA = a.manager;
  ownerB = b.owner;
});

describe("repository create paths stamp the session's companyId", () => {
  it("clients, suppliers, catalogue items, notes", async () => {
    const client = await createClient(managerA.id, { clientType: "company", fullName: "Acme", companyName: "Acme" } as never, managerA.companyId);
    expect(String((client as { companyId?: unknown }).companyId)).toBe(String(companyA));

    const supplier = await createSupplier(managerA.id, { fullName: "Supply SA" } as never, managerA.companyId);
    expect(String((supplier as { companyId?: unknown }).companyId)).toBe(String(companyA));

    const item = await createCatalogueItem(
      managerA.id,
      { name: "Tile", priceExcludingTax: 1000, vatRate: 17, type: "product" } as never,
      managerA.companyId
    );
    expect(String((item as { companyId?: unknown }).companyId)).toBe(String(companyA));

    const note = await createNote(
      managerA.id,
      { title: "Call back", description: "Call the client back", linkedType: "client", linkedId: String(client._id) } as never,
      [managerA.id, ownerA.id],
      managerA.companyId
    );
    expect(note).not.toBeNull();
    expect(String((note as { companyId?: unknown }).companyId)).toBe(String(companyA));
  });

  it("interactions and client attachments", async () => {
    const client = await makeClient({ userId: ownerA.id, companyId: companyA });
    const interaction = await createInteraction(managerA.id, [managerA.id, ownerA.id], String(client._id), { type: "call", title: "Intro", date: new Date("2026-11-20T10:00:00.000Z") } as never, managerA.companyId);
    expect(String((interaction as { companyId?: unknown }).companyId)).toBe(String(companyA));

    const attachment = await createAttachment(
      managerA.id,
      [managerA.id, ownerA.id],
      String(client._id),
      { fileName: "plan.pdf", fileUrl: "https://files.test/plan.pdf" } as never,
      managerA.companyId
    );
    expect(String((attachment as { companyId?: unknown }).companyId)).toBe(String(companyA));
  });

  it("activity logs resolve the company from the user when none is passed", async () => {
    await createActivityLog(managerA.id, { action: "client_created", entityType: "client", entityName: "Acme" } as never);
    const log = await ActivityLog.findOne({ user: managerA.id }).lean<{ companyId?: unknown } | null>();
    expect(String(log?.companyId)).toBe(String(companyA));
  });

  it("falls back to the creator's company when no companyId is passed", async () => {
    const client = await createClient(ownerB.id, { clientType: "company", fullName: "Fallback", companyName: "Fallback" } as never);
    expect(String((client as { companyId?: unknown }).companyId)).toBe(String(companyB));
  });

  it("ignores a companyId smuggled into the payload", async () => {
    const client = await createClient(
      ownerB.id,
      { clientType: "company", fullName: "Smuggle", companyName: "Smuggle", companyId: String(companyA) } as never,
      ownerB.companyId
    );
    expect(String((client as { companyId?: unknown }).companyId)).toBe(String(companyB));
  });

  it("company profile", async () => {
    await createCompanyProfile({
      user: ownerA.id,
      companyName: "Alpha Write",
      ownerName: "Owner",
      phone: "+352 1",
      businessEmail: "a@a.test",
      streetNumber: "1",
      streetName: "Rue",
      postalCode: "L-1",
      city: "Luxembourg",
      country: "Luxembourg",
      vatNumber: "LU12345678",
    } as never);
    const profile = await CompanyProfile.findOne({ user: ownerA.id }).lean<{ companyId?: unknown } | null>();
    expect(String(profile?.companyId)).toBe(String(companyA));
  });
});

describe("quote → sign → invoice → payment chain", () => {
  it("keeps the company of the quote on every record", async () => {
    const client = await makeClient({ userId: ownerA.id, companyId: companyA });

    const created = await createQuote(
      managerA.id,
      {
        clientId: String(client._id),
        lineItems: [{ name: "Work", quantity: 2, unitPriceExcludingTax: 10000, discountPercentage: 0, vatRate: 17 }],
      } as never,
      [managerA.id, ownerA.id],
      managerA.companyId
    );
    expect(created.kind).toBe("ok");
    const quoteId = (created as { quote: { _id: string } }).quote._id;
    const quote = await Quote.findOne({ _id: quoteId }).lean<{ companyId?: unknown } | null>();
    expect(String(quote?.companyId)).toBe(String(companyA));
    const sequence = await QuoteSequence.findOne({ user: ownerA.id }).lean<{ companyId?: unknown } | null>();
    expect(String(sequence?.companyId)).toBe(String(companyA));

    // Public signing (no session): the signature copies the quote's company.
    const token = "sign-token-write-path-0001";
    await Quote.updateOne(
      { _id: quoteId },
      { $set: { status: "sent", signatureToken: token, signatureTokenExpiry: new Date(Date.now() + 86_400_000) } }
    );
    const { POST: signPost } = await import("@/app/api/sign/[token]/route");
    const signResponse = await signPost(jsonRequest(`/api/sign/${token}`, { signatureDataUrl: PNG, signerName: "Client A", approved: true }), { params: Promise.resolve({ token }) });
    expect(signResponse.status).toBeLessThan(300);
    const signature = await QuoteSignature.findOne({ quoteId }).lean<{ companyId?: unknown } | null>();
    expect(String(signature?.companyId)).toBe(String(companyA));

    // Convert to invoice as another member of the company.
    session.user = managerA;
    await Quote.updateOne({ _id: quoteId }, { $set: { status: "accepted" } });
    const { POST: invoicePost } = await import("@/app/api/invoices/route");
    const invoiceResponse = await invoicePost(
      jsonRequest("/api/invoices", { quoteId: String(quoteId), dueDate: "2026-12-31" })
    );
    expect(invoiceResponse.status).toBeLessThan(300);
    const invoice = await Invoice.findOne({ quoteId }).lean<{ _id: mongoose.Types.ObjectId; companyId?: unknown } | null>();
    expect(String(invoice?.companyId)).toBe(String(companyA));
    // Client report 17 Dec 2026 (I8): the converted invoice is a draft; it is issued before it can be paid.
    const { POST: issuePost } = await import("@/app/api/invoices/[id]/issue/route");
    const issued = await issuePost(jsonRequest(`/api/invoices/${invoice!._id}/issue`, { confirmMissingAddress: true }), { params: Promise.resolve({ id: String(invoice!._id) }) });
    expect(issued.status).toBe(200);

    // Manual payment through the session route.
    const { POST: paymentPost } = await import("@/app/api/invoices/[id]/payments/route");
    const paymentResponse = await paymentPost(
      jsonRequest(`/api/invoices/${invoice!._id}/payments`, { amount: 1000, method: "bank_transfer" }),
      { params: Promise.resolve({ id: String(invoice!._id) }) }
    );
    expect(paymentResponse.status).toBeLessThan(300);
    const manualPayment = await Payment.findOne({ invoiceId: invoice!._id, source: "manual" }).lean<{ companyId?: unknown } | null>();
    expect(String(manualPayment?.companyId)).toBe(String(companyA));

    // Stripe checkout completion (public / webhook flow): copies the invoice's company.
    await finalizeStripeInvoiceCheckoutSession(
      {
        payment_status: "paid",
        payment_intent: "pi_write_path_0001",
        amount_total: 500,
        currency: "eur",
        metadata: { invoiceId: String(invoice!._id), paymentType: "remaining_balance" },
      } as unknown as Stripe.Checkout.Session,
      { sendReceipt: false }
    );
    const stripePayment = await Payment.findOne({ stripePaymentId: "pi_write_path_0001" }).lean<{ companyId?: unknown } | null>();
    expect(String(stripePayment?.companyId)).toBe(String(companyA));
  });

  it("duplicating a quote keeps the company", async () => {
    const client = await makeClient({ userId: ownerA.id, companyId: companyA });
    const created = await createQuote(
      ownerA.id,
      { clientId: String(client._id), lineItems: [{ name: "X", quantity: 1, unitPriceExcludingTax: 100, discountPercentage: 0, vatRate: 17 }] } as never,
      [ownerA.id, managerA.id],
      ownerA.companyId
    );
    const quoteId = (created as { quote: { _id: string } }).quote._id;
    const duplicated = await duplicateQuoteById([ownerA.id, managerA.id], String(quoteId), managerA.id, managerA.companyId);
    expect(duplicated.kind).toBe("ok");
    const copy = await Quote.findOne({ _id: { $ne: quoteId }, user: managerA.id }).lean<{ companyId?: unknown } | null>();
    expect(String(copy?.companyId)).toBe(String(companyA));
  });
});

describe("background jobs and plugin safety net", () => {
  it("recurring invoices copy the source invoice's company", async () => {
    const client = await makeClient({ userId: ownerA.id, companyId: companyA });
    const source = await makeInvoice({ userId: ownerA.id, companyId: companyA, client, sequence: 1 });
    const sourceDoc = await Invoice.findOne({ _id: source._id }).lean<RecurrenceInvoiceLike>();
    await duplicateInvoiceForRecurrence({
      sourceInvoice: sourceDoc!,
      recurrence: { frequency: "monthly", customIntervalDays: null, nextOccurrenceAt: new Date("2026-12-01T00:00:00.000Z") },
    } as never);
    const copies = await Invoice.find({ _id: { $ne: source._id } }).lean<Array<{ companyId?: unknown }>>();
    expect(copies.length).toBe(1);
    expect(String(copies[0].companyId)).toBe(String(companyA));
  });

  it("reminder logs and notifications created by cron get the owner's company", async () => {
    const client = await makeClient({ userId: ownerA.id, companyId: companyA });
    const invoice = await makeInvoice({ userId: ownerA.id, companyId: companyA, client, sequence: 2 });
    const log = await ReminderLog.create({
      userId: ownerA.id,
      invoiceId: invoice._id,
      level: 1,
      status: "sent",
      channel: "email",
      sentAt: new Date(),
    });
    expect(String(log.companyId)).toBe(String(companyA));

    const notification = await Notification.create({ userId: managerA.id, type: "reminder_sent", title: "Sent", message: "Reminder sent" });
    expect(String(notification.companyId)).toBe(String(companyA));
  });

  it("reminder settings upsert stores the session company", async () => {
    session.user = ownerA;
    const { PATCH } = await import("@/app/api/reminders/settings/route");
    const response = await PATCH(
      new NextRequest(new URL("/api/reminders/settings", "http://localhost:3100"), {
        method: "PATCH",
        body: JSON.stringify({ messageLocale: "fr" }),
        headers: { "content-type": "application/json" },
      })
    );
    expect(response.status).toBeLessThan(300);
    const settings = await ReminderSettings.findOne({ userId: ownerA.id }).lean<{ companyId?: unknown } | null>();
    expect(String(settings?.companyId)).toBe(String(companyA));
  });

  it("never overwrites an explicit companyId", async () => {
    const client = await makeClient({ userId: ownerA.id, companyId: companyB });
    expect(String((client as { companyId?: unknown }).companyId)).toBe(String(companyB));
  });
});
