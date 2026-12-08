/**
 * Regression tests, found while testing a trial workspace end to end:
 * - recording a payment on a TEST- (trial) or custom-pattern invoice failed with a 500;
 * - a new catalogue item without an attachment was rejected (null attachment fields);
 * - the expenses Drafts panel asked for more rows than the list API allows;
 * - a platform settings row created by the model default gave trial companies no modules.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import Plan from "@/db/models/Plan";
import PlatformSettings from "@/db/models/PlatformSettings";
import { ensurePlatformDefaults } from "@/db/repository/platform-settings";
import { DEFAULT_TRIAL_MODULE_KEYS, TRIAL_PLAN_KEY } from "@/lib/trial/config";
import { createCatalogueItemSchema } from "@/validators/catalogue.schema";
import { expenseListFilterSchema } from "@/validators/expense.schema";
import { makeClient, makeCompany, makeInvoice, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () =>
    session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" };
  return { default: getMe, useMe: getMe };
});

beforeAll(async () => {
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  session.user = null;
});

async function seedInvoice(numbering: { invoiceNumber: string; pattern: string; sequence: number }) {
  const company = await makeCompany({ name: "Garage Test" });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  await setCompanyOwner(company._id, owner._id);
  session.user = { id: String(owner._id), name: owner.name, email: owner.email, role: owner.role, companyId: String(company._id) };
  const client = await makeClient({ userId: owner._id, companyId: company._id });
  const invoice = await makeInvoice({ userId: owner._id, companyId: company._id, client, sequence: 1 });
  // Stored like a trial or custom-numbered invoice, with a 30 % deposit.
  await Invoice.collection.updateOne(
    { _id: invoice._id },
    {
      $set: {
        invoiceNumber: numbering.invoiceNumber,
        invoiceNumberPattern: numbering.pattern,
        invoiceNumberYear: 2026,
        invoiceNumberSequence: numbering.sequence,
        depositPercentage: 30,
        depositAmount: Math.round((invoice.totalIncludingTax as number) * 0.3),
        dueDate: new Date(Date.now() + 30 * 86_400_000),
      },
    }
  );
  return Invoice.findById(invoice._id).lean<{ _id: mongoose.Types.ObjectId; totalIncludingTax: number; depositAmount: number }>();
}

async function postPayment(invoiceId: mongoose.Types.ObjectId, amount: number) {
  const { POST } = await import("@/app/api/invoices/[id]/payments/route");
  return POST(
    new NextRequest(new URL(`/api/invoices/${invoiceId}/payments`, "http://localhost:3100"), {
      method: "POST",
      body: JSON.stringify({ amount, method: "bank_transfer" }),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: String(invoiceId) }) }
  );
}

describe("manual payment on invoices numbered by a pattern", () => {
  it.each([
    ["trial (TEST-)", { invoiceNumber: "TEST-2026-001", pattern: "TEST-{YYYY}-{SEQ:3}", sequence: 1 }],
    ["custom pattern", { invoiceNumber: "GAR/2026/0007", pattern: "GAR/{YYYY}/{SEQ:4}", sequence: 7 }],
  ])("%s: partial then full payment update the status and keep the number and deposit", async (_label, numbering) => {
    const invoice = (await seedInvoice(numbering))!;

    const partial = await postPayment(invoice._id, 1000);
    expect(partial.status).toBe(200);
    let stored = await Invoice.findById(invoice._id).lean<{ status: string; invoiceNumber: string; depositAmount: number }>();
    expect(stored?.status).toBe("partial_paid");

    const rest = await postPayment(invoice._id, invoice.totalIncludingTax - 1000);
    expect(rest.status).toBe(200);
    stored = await Invoice.findById(invoice._id).lean<{ status: string; invoiceNumber: string; depositAmount: number }>();
    expect(stored?.status).toBe("paid");
    expect(stored?.invoiceNumber).toBe(numbering.invoiceNumber);
    expect(stored?.depositAmount).toBe(invoice.depositAmount);
  });
});

describe("new catalogue item without an attachment", () => {
  it("accepts the form's null attachment fields", () => {
    const parsed = createCatalogueItemSchema.safeParse({
      name: "Vidange",
      type: "service",
      priceExcludingTax: 9000,
      vatRate: 17,
      currency: "EUR",
      attachmentUrl: null,
      attachmentKey: null,
      attachmentMimeType: null,
      attachmentName: null,
      customFields: {},
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.attachmentUrl).toBeUndefined();
  });

  it("still rejects an invalid attachment URL", () => {
    const parsed = createCatalogueItemSchema.safeParse({ name: "X", type: "product", priceExcludingTax: 1, attachmentUrl: "not a url" });
    expect(parsed.success).toBe(false);
  });
});

describe("expenses Drafts panel query", () => {
  it("is within the list API limit", () => {
    expect(expenseListFilterSchema.safeParse({ status: "draft", page: "1", limit: "100" }).success).toBe(true);
    expect(expenseListFilterSchema.safeParse({ status: "draft", page: "1", limit: "5000" }).success).toBe(false);
  });
});

describe("trial modules of the platform settings", () => {
  it("a new settings row lists every default trial module", async () => {
    const settings = await ensurePlatformDefaults();
    expect(settings.trial.moduleKeys).toEqual(DEFAULT_TRIAL_MODULE_KEYS);
    const plan = await Plan.findOne({ key: TRIAL_PLAN_KEY }).lean<{ includedModuleKeys: string[] }>();
    expect(plan?.includedModuleKeys.length).toBeGreaterThan(0);
  });

  it("a row stored with no module and never saved by an admin gets the defaults, and the trial plan follows", async () => {
    await PlatformSettings.collection.insertOne({ key: "default", trial: { moduleKeys: [], durationDays: 14 }, updatedByAdminId: null });
    await Plan.collection.insertOne({ key: TRIAL_PLAN_KEY, includedModuleKeys: [], visibility: "private", isActive: true });

    const settings = await ensurePlatformDefaults();
    expect(settings.trial.moduleKeys).toEqual(DEFAULT_TRIAL_MODULE_KEYS);
    const plan = await Plan.findOne({ key: TRIAL_PLAN_KEY }).lean<{ includedModuleKeys: string[] }>();
    expect(plan?.includedModuleKeys).toContain("expenses");
    expect(plan?.includedModuleKeys).toContain("construction");
  });

  it("an empty list saved by a Super Admin stays empty", async () => {
    const adminId = new mongoose.Types.ObjectId();
    await PlatformSettings.collection.insertOne({ key: "default", trial: { moduleKeys: [], durationDays: 14 }, updatedByAdminId: adminId });

    const settings = await ensurePlatformDefaults();
    expect(settings.trial.moduleKeys).toEqual([]);
  });
});
