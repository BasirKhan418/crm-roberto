/**
 * M01/B5: invoices, payments, reminders and public pay links read/update/delete only inside the
 * caller's company, with LEGACY_SCOPE_FALLBACK on and off. Calls the real route handlers.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import ReminderLog from "@/db/models/ReminderLog";
import ReminderSettings from "@/db/models/ReminderSettings";
import { makeClient, makeCompany, makeInvoice, makeUser, seedObjectId, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () =>
    session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" };
  return { default: getMe, useMe: getMe };
});

const invoicesRoute = await import("@/app/api/invoices/route");
const invoiceRoute = await import("@/app/api/invoices/[id]/route");
const paymentsRoute = await import("@/app/api/invoices/[id]/payments/route");
const paymentsDoneRoute = await import("@/app/api/invoices/[id]/paymentsDone/route");
const kpisRoute = await import("@/app/api/invoices/kpis/route");
const logsRoute = await import("@/app/api/invoices/[id]/reminders/logs/route");
const pauseRoute = await import("@/app/api/invoices/[id]/reminders/pause/route");
const payRoute = await import("@/app/api/pay/[token]/route");
const reminderSettingsRoute = await import("@/app/api/reminders/settings/route");

const ALPHA_TOKEN = "alpha-pay-token-0123456789abcdef0123456789abcdef";

type Tenant = {
  companyId: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  session: SessionUser;
};

async function seedTenant(name: string): Promise<Tenant> {
  const company = await makeCompany({ name });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  await setCompanyOwner(company._id, owner._id);
  return {
    companyId: company._id,
    ownerId: owner._id,
    session: { id: String(owner._id), name: owner.name, email: owner.email, role: "administrator", companyId: String(company._id) },
  };
}

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (url: string) => new NextRequest(`http://localhost${url}`);
const json = (url: string, method: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: JSON.stringify(body) });

let alpha: Tenant;
let beta: Tenant;
let alphaInvoiceId: string;
let alphaLegacyInvoiceId: string;
let betaInvoiceId: string;

beforeAll(async () => {
  await startMongo();
}, 120_000);

afterAll(async () => {
  delete process.env.LEGACY_SCOPE_FALLBACK;
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  session.user = null;
  alpha = await seedTenant("Alpha");
  beta = await seedTenant("Beta");

  const alphaClient = await makeClient({ userId: alpha.ownerId, companyId: alpha.companyId, fullName: "Alpha Client" });
  const betaClient = await makeClient({ userId: beta.ownerId, companyId: beta.companyId, fullName: "Beta Client" });

  const alphaInvoice = await makeInvoice({
    userId: alpha.ownerId,
    companyId: alpha.companyId,
    client: alphaClient,
    status: "partial_paid",
    sequence: 1,
    paymentToken: ALPHA_TOKEN,
  });
  // Legacy record created before M01: no companyId yet, owned by an Alpha user.
  const alphaLegacy = await makeInvoice({ userId: alpha.ownerId, companyId: null, client: alphaClient, sequence: 9 });
  // The owner plugin stamps companyId on new docs; unset it at collection level to mimic a pre-M01 record.
  await Invoice.collection.updateOne({ _id: alphaLegacy._id }, { $set: { companyId: null } });
  const betaInvoice = await makeInvoice({ userId: beta.ownerId, companyId: beta.companyId, client: betaClient, sequence: 1 });

  alphaInvoiceId = String(alphaInvoice._id);
  alphaLegacyInvoiceId = String(alphaLegacy._id);
  betaInvoiceId = String(betaInvoice._id);

  await ReminderLog.create({
    userId: alpha.ownerId,
    companyId: alpha.companyId,
    invoiceId: alphaInvoice._id,
    level: 1,
    channel: "email",
    status: "sent",
    subject: "Alpha reminder",
    bodyPreview: "",
    recipientEmail: "client@alpha.test",
    sentAt: new Date(),
  });
});

describe.each(["true", "false"])("invoice read path with LEGACY_SCOPE_FALLBACK=%s", (fallback) => {
  beforeAll(() => {
    process.env.LEGACY_SCOPE_FALLBACK = fallback;
  });

  it("list: Beta never sees Alpha invoices; Alpha sees its legacy invoice only in fallback mode", async () => {
    session.user = beta.session;
    const betaList = await (await invoicesRoute.GET(get("/api/invoices?limit=100"))).json();
    const betaIds = betaList.data.map((row: { _id: string }) => row._id);
    expect(betaIds).toEqual([betaInvoiceId]);
    expect(JSON.stringify(betaList)).not.toContain("Alpha Client");

    session.user = alpha.session;
    const alphaList = await (await invoicesRoute.GET(get("/api/invoices?limit=100"))).json();
    const alphaIds = alphaList.data.map((row: { _id: string }) => row._id);
    expect(alphaIds).toContain(alphaInvoiceId);
    expect(alphaIds).not.toContain(betaInvoiceId);
    expect(alphaIds.includes(alphaLegacyInvoiceId)).toBe(fallback === "true");
  });

  it("list with search keeps the company scope (search $or does not replace the scope)", async () => {
    session.user = beta.session;
    const body = await (await invoicesRoute.GET(get("/api/invoices?search=FAC&status=overdue&limit=100"))).json();
    for (const row of body.data as Array<{ _id: string }>) {
      expect([alphaInvoiceId, alphaLegacyInvoiceId]).not.toContain(row._id);
    }
  });

  it("get by id: another company's invoice (current or legacy) is 404", async () => {
    session.user = beta.session;
    expect((await invoiceRoute.GET(get("/"), idParams(alphaInvoiceId))).status).toBe(404);
    expect((await invoiceRoute.GET(get("/"), idParams(alphaLegacyInvoiceId))).status).toBe(404);

    session.user = alpha.session;
    expect((await invoiceRoute.GET(get("/"), idParams(alphaInvoiceId))).status).toBe(200);
    expect((await invoiceRoute.GET(get("/"), idParams(alphaLegacyInvoiceId))).status).toBe(fallback === "true" ? 200 : 404);
  });

  it("update: Beta cannot modify Alpha's invoice", async () => {
    session.user = beta.session;
    const response = await invoiceRoute.PATCH(
      json("/", "PATCH", { legalRecoveryCourtLocation: "luxembourg" }),
      idParams(alphaInvoiceId)
    );
    expect(response.status).toBe(404);
    const stored = await Invoice.findOne({ _id: alphaInvoiceId, companyId: alpha.companyId }).lean();
    expect(stored?.legalRecoveryCourtLocation ?? null).toBeNull();
  });

  it("delete: Beta cannot delete Alpha's invoice or its payments", async () => {
    session.user = beta.session;
    expect((await invoiceRoute.DELETE(get("/"), idParams(alphaInvoiceId))).status).toBe(404);
    expect(await Invoice.countDocuments({ _id: alphaInvoiceId })).toBe(1);
    expect(await Payment.countDocuments({ invoiceId: new mongoose.Types.ObjectId(alphaInvoiceId) })).toBe(1);
  });

  it("payments: Beta cannot list, add, edit or delete payments of Alpha's invoice", async () => {
    session.user = beta.session;
    const paymentId = String(seedObjectId(`payment:${alphaInvoiceId}`));
    expect((await paymentsRoute.GET(get("/"), idParams(alphaInvoiceId))).status).toBe(404);
    expect((await paymentsDoneRoute.GET(get("/"), idParams(alphaInvoiceId))).status).toBe(404);
    expect((await paymentsRoute.POST(json("/", "POST", { amount: 100, method: "cash" }), idParams(alphaInvoiceId))).status).toBe(404);
    expect(
      (await paymentsRoute.PATCH(
        json("/", "PATCH", { paymentId, amount: 1, method: "cash", paidAt: "2026-11-30" }),
        idParams(alphaInvoiceId)
      )).status
    ).toBe(404);
    expect((await paymentsRoute.DELETE(json("/", "DELETE", { paymentId }), idParams(alphaInvoiceId))).status).toBe(404);
    expect(await Payment.countDocuments({ invoiceId: new mongoose.Types.ObjectId(alphaInvoiceId) })).toBe(1);

    session.user = alpha.session;
    const alphaPayments = await (await paymentsRoute.GET(get("/"), idParams(alphaInvoiceId))).json();
    expect(alphaPayments.data.map((row: { _id: string }) => row._id)).toEqual([paymentId]);
  });

  it("payments of one company never count for an invoice of another company", async () => {
    // A forged Beta payment pointing at Alpha's invoice id.
    await Payment.create({
      userId: beta.ownerId,
      companyId: beta.companyId,
      invoiceId: new mongoose.Types.ObjectId(alphaInvoiceId),
      stripePaymentId: "manual_forged_beta",
      amount: 999999,
      currency: "eur",
      type: "full",
      status: "succeeded",
      method: "cash",
      source: "manual",
      paidAt: new Date(),
    });

    session.user = alpha.session;
    const alphaPayments = await (await paymentsRoute.GET(get("/"), idParams(alphaInvoiceId))).json();
    expect(alphaPayments.data).toHaveLength(1);

    const pay = await (await payRoute.GET(get("/"), { params: Promise.resolve({ token: ALPHA_TOKEN }) })).json();
    expect(pay.data.totalPaid).toBeLessThan(999999);
    expect(pay.data.remainingAmount).toBeGreaterThan(0);
  });

  it("kpis only aggregate the caller's company", async () => {
    session.user = beta.session;
    const body = await (await kpisRoute.GET()).json();
    expect(body.data.all.count).toBe(1);
  });

  it("reminder logs and pause: Alpha's invoice is 404 for Beta", async () => {
    session.user = beta.session;
    expect((await logsRoute.GET(get("/"), idParams(alphaInvoiceId))).status).toBe(404);
    expect((await pauseRoute.POST(get("/"), idParams(alphaInvoiceId))).status).toBe(404);

    session.user = alpha.session;
    const logs = await (await logsRoute.GET(get("/"), idParams(alphaInvoiceId))).json();
    expect(JSON.stringify(logs)).toContain("Alpha reminder");
  });

  it("reminder settings are per company: Beta's update never touches Alpha's settings", async () => {
    session.user = alpha.session;
    expect((await reminderSettingsRoute.GET()).status).toBe(200);
    session.user = beta.session;
    expect((await reminderSettingsRoute.GET()).status).toBe(200);
    const patch = await reminderSettingsRoute.PATCH(json("/", "PATCH", { messageLocale: "en" }));
    expect(patch.status).toBe(200);

    const alphaSettings = await ReminderSettings.findOne({ companyId: alpha.companyId }).lean<{ messageLocale?: string } | null>();
    const betaSettings = await ReminderSettings.findOne({ companyId: beta.companyId }).lean<{ messageLocale?: string } | null>();
    expect(alphaSettings?.messageLocale).not.toBe("en");
    expect(betaSettings?.messageLocale).toBe("en");
  });
});
