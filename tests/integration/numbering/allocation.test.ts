/**
 * M02/B5: per-company numbering formats on top of the M01 Counter. Invoices stay unique and
 * continuous; a format change continues the sequence and never renumbers issued documents.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import CompanySettings from "@/db/models/CompanySettings";
import Counter from "@/db/models/Counter";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import { getCompanySettings, updateNumbering } from "@/db/repository/company-settings";
import { peekSequence } from "@/db/repository/counter";
import { ensureInvoiceIndexes } from "@/db/repository/ensureInvoiceIndexes";
import { createQuote } from "@/db/repository/quote";
import { loadTenantScope } from "@/lib/company-scope";
import { createInvoiceWithUniqueNumber, isNumberingConflictError } from "@/lib/invoice-number";
import { makeClient, makeCompany, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () =>
    session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" };
  return { default: getMe, useMe: getMe };
});

const YEAR = new Date().getFullYear();
const YY = String(YEAR % 100).padStart(2, "0");

type Seeded = Awaited<ReturnType<typeof seedCompany>>;

async function seedCompany(name: string) {
  const company = await makeCompany({ name });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  const manager = await makeUser({ companyId: company._id, role: "manager" });
  await setCompanyOwner(company._id, owner._id);
  const client = await makeClient({ userId: owner._id, companyId: company._id });
  const ownerSession: SessionUser = {
    id: String(owner._id),
    name: owner.name,
    email: owner.email,
    role: "administrator",
    companyId: String(company._id),
  };
  return { companyId: company._id as mongoose.Types.ObjectId, ownerId: owner._id, managerId: manager._id, client, ownerSession };
}

function invoicePayload(seeded: Seeded, userId: mongoose.Types.ObjectId) {
  return (invoiceNumber: string) => ({
    userId,
    invoiceNumber,
    date: new Date(),
    dueDate: new Date(Date.now() + 30 * 86_400_000),
    status: "unpaid",
    clientId: seeded.client._id,
    clientSnapshot: { fullName: seeded.client.fullName, email: seeded.client.email ?? null },
    lineItems: [
      {
        lineType: "custom",
        name: "Labour",
        quantity: 1,
        unitPriceExcludingTax: 10000,
        baseUnitPriceExcludingTax: 10000,
        discountPercentage: 0,
        vatRate: 17,
        totalExcludingTaxBeforeDiscount: 10000,
        discountAmountExcludingTax: 0,
        totalExcludingTax: 10000,
        vatAmount: 1700,
        totalIncludingTax: 11700,
      },
    ],
    totalExcludingTax: 10000,
    totalVat: 1700,
    totalIncludingTax: 11700,
  });
}

const issue = (seeded: Seeded, userId = seeded.ownerId) =>
  createInvoiceWithUniqueNumber({ companyId: seeded.companyId, year: YEAR, payloadFactory: invoicePayload(seeded, userId) });

async function createTestQuote(seeded: Seeded) {
  const scope = await loadTenantScope(seeded.companyId);
  const result = await createQuote(
    String(seeded.ownerId),
    {
      clientId: String(seeded.client._id),
      lineItems: [{ name: "Work", quantity: 1, unitPriceExcludingTax: 1000, vatRate: 17 }],
    } as never,
    scope,
    String(seeded.companyId)
  );
  if (result.kind !== "ok") throw new Error(`quote not created: ${result.kind}`);
  return result.quote;
}

function putRequest(body: unknown) {
  return new NextRequest("http://localhost/api/settings/numbering", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeAll(async () => {
  await startMongo();
  await Promise.all([Invoice.init(), Quote.init(), Counter.init(), CompanySettings.init()]);
}, 120_000);

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  session.user = null;
});

describe("default numbering (no CompanySettings yet)", () => {
  it("produces FAC-YYYY-001… exactly like the legacy allocator and records the pattern", async () => {
    const alpha = await seedCompany("Alpha");
    const first = await issue(alpha);
    const second = await issue(alpha, alpha.managerId);

    expect(first.invoiceNumber).toBe(`FAC-${YEAR}-001`);
    expect(second.invoiceNumber).toBe(`FAC-${YEAR}-002`);
    expect(first.invoiceNumberYear).toBe(YEAR);
    expect(first.invoiceNumberSequence).toBe(1);
    expect(first.invoiceNumberPattern).toBe("FAC-{YYYY}-{SEQ:3}");
    expect(await CompanySettings.countDocuments({ companyId: alpha.companyId })).toBe(1);
  });

  it("produces DEV-YYYY-001 for quotes", async () => {
    const alpha = await seedCompany("Alpha");
    const quote = await createTestQuote(alpha);
    expect(quote.quoteNumber).toBe(`DEV-${YEAR}-001`);
    const stored = await Quote.findOne({ _id: quote._id, companyId: alpha.companyId }).lean();
    expect(stored?.quoteNumberYear).toBe(YEAR);
    expect(stored?.quoteNumberSequence).toBe(1);
    expect(stored?.quoteNumberPattern).toBe("DEV-{YYYY}-{SEQ:3}");
  });

  it("concurrent first loads create exactly one settings document", async () => {
    const alpha = await seedCompany("Alpha");
    await Promise.all(Array.from({ length: 10 }, () => getCompanySettings(alpha.companyId)));
    expect(await CompanySettings.countDocuments({ companyId: alpha.companyId })).toBe(1);
  });
});

describe("changing the format", () => {
  it("continues the sequence: F{YY}/{SEQ:5} after 3 invoices gives F<YY>/00004", async () => {
    const alpha = await seedCompany("Alpha");
    for (let index = 0; index < 3; index += 1) await issue(alpha);

    const result = await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { invoice: { pattern: "F{YY}/{SEQ:5}", resetPolicy: "yearly" } },
    });
    expect(result.success).toBe(true);

    const next = await issue(alpha);
    expect(next.invoiceNumber).toBe(`F${YY}/00004`);
    expect(next.invoiceNumberSequence).toBe(4);
    expect(await peekSequence({ companyId: alpha.companyId, key: `invoice:${YEAR}` })).toBe(4);
  });

  it("never renumbers issued invoices: not on change, not on re-save, not by the legacy normalizer", async () => {
    const alpha = await seedCompany("Alpha");
    const issued = [await issue(alpha), await issue(alpha)];
    await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { invoice: { pattern: "INV-{YYYY}-{SEQ:4}", resetPolicy: "yearly" } },
    });
    const custom = await issue(alpha);
    expect(custom.invoiceNumber).toBe(`INV-${YEAR}-0003`);

    // A re-save through the document hooks keeps the rendered number (it is not canonicalized to FAC).
    const doc = await Invoice.findOne({ _id: custom._id, companyId: alpha.companyId });
    doc!.notes = "edited";
    await doc!.save();
    await ensureInvoiceIndexes();

    const stored = await Invoice.find({ companyId: alpha.companyId }).sort({ invoiceNumberSequence: 1 }).lean();
    expect(stored.map((invoice) => invoice.invoiceNumber)).toEqual([
      issued[0].invoiceNumber,
      issued[1].invoiceNumber,
      `INV-${YEAR}-0003`,
    ]);
  });

  it("50 concurrent allocations with a custom format are unique and continuous", async () => {
    const alpha = await seedCompany("Alpha");
    await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { invoice: { pattern: "F{YY}/{SEQ:5}", resetPolicy: "yearly" } },
    });

    const created = await Promise.all(
      Array.from({ length: 50 }, (_, index) => issue(alpha, index % 2 === 0 ? alpha.ownerId : alpha.managerId))
    );
    const numbers = created.map((invoice) => invoice.invoiceNumber).sort();
    expect(numbers).toEqual(Array.from({ length: 50 }, (_, index) => `F${YY}/${String(index + 1).padStart(5, "0")}`));
  });

  it("quote formats continue their sequence too", async () => {
    const alpha = await seedCompany("Alpha");
    await createTestQuote(alpha);
    await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { quote: { pattern: "Q{YYYY}{MM}-{SEQ:2}", resetPolicy: "yearly" } },
    });
    const quote = await createTestQuote(alpha);
    const month = String(new Date().getMonth() + 1).padStart(2, "0");
    expect(quote.quoteNumber).toBe(`Q${YEAR}${month}-02`);
  });

  it("another company keeps its own format and sequence", async () => {
    const alpha = await seedCompany("Alpha");
    const beta = await seedCompany("Beta");
    await issue(alpha);
    await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { invoice: { pattern: "A-{YYYY}-{SEQ:4}", resetPolicy: "yearly" } },
    });
    await issue(alpha);

    const betaFirst = await issue(beta);
    expect(betaFirst.invoiceNumber).toBe(`FAC-${YEAR}-001`);
    expect(String(betaFirst.companyId)).toBe(String(beta.companyId));
  });

  it("appends history and writes audit entries only for real changes", async () => {
    const alpha = await seedCompany("Alpha");
    const payload = { invoice: { pattern: "F{YY}/{SEQ:5}", resetPolicy: "yearly" as const } };
    await updateNumbering({ companyId: alpha.companyId, userId: String(alpha.ownerId), payload });
    await updateNumbering({ companyId: alpha.companyId, userId: String(alpha.ownerId), payload });

    const settings = await CompanySettings.findOne({ companyId: alpha.companyId }).lean();
    expect(settings?.numbering.history).toHaveLength(1);
    expect(settings?.numbering.history[0]).toMatchObject({ docType: "invoice", pattern: "F{YY}/{SEQ:5}", resetPolicy: "yearly" });
    const audit = await AuditLog.find({ companyId: alpha.companyId, entityType: "companySettings" }).lean();
    expect(audit.map((entry) => entry.fieldName)).toEqual(["numbering.invoice.pattern"]);
  });

  it("rejects an invalid pattern with its code", async () => {
    const alpha = await seedCompany("Alpha");
    const result = await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { invoice: { pattern: "F-{SEQ:5}", resetPolicy: "yearly" } },
    });
    expect(result).toMatchObject({ success: false, status: 400, field: "invoice.pattern" });
    expect(!result.success && result.message).toContain("numbering.yearRequired");
  });
});

describe("reset policy", () => {
  it("is locked once an invoice was issued this year (409 resetPolicyLocked), numbers untouched", async () => {
    const alpha = await seedCompany("Alpha");
    await issue(alpha);
    const result = await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { invoice: { pattern: "F-{SEQ:6}", resetPolicy: "never" } },
    });
    expect(result).toMatchObject({ success: false, status: 409, field: "invoice.resetPolicy" });
    expect(!result.success && result.message).toContain("numbering.resetPolicyLocked");
    expect((await issue(alpha)).invoiceNumber).toBe(`FAC-${YEAR}-002`);
  });

  it("can change before the first invoice of the year; 'never' uses the invoice:all counter", async () => {
    const alpha = await seedCompany("Alpha");
    const changed = await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { invoice: { pattern: "F-{SEQ:6}", resetPolicy: "never" } },
    });
    expect(changed.success).toBe(true);

    expect((await issue(alpha)).invoiceNumber).toBe("F-000001");
    expect((await issue(alpha)).invoiceNumber).toBe("F-000002");
    expect(await peekSequence({ companyId: alpha.companyId, key: "invoice:all" })).toBe(2);

    const back = await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { invoice: { pattern: "FAC-{YYYY}-{SEQ:3}", resetPolicy: "yearly" } },
    });
    expect(back).toMatchObject({ success: false, status: 409 });
  });

  it("locks quote reset-policy changes the same way", async () => {
    const alpha = await seedCompany("Alpha");
    await createTestQuote(alpha);
    const result = await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { quote: { pattern: "Q-{SEQ:5}", resetPolicy: "never" } },
    });
    expect(result).toMatchObject({ success: false, status: 409, field: "quote.resetPolicy" });
  });
});

describe("conflicts", () => {
  it("throws NumberingConflictError after the retries when every number is taken", async () => {
    const alpha = await seedCompany("Alpha");
    await updateNumbering({
      companyId: alpha.companyId,
      userId: String(alpha.ownerId),
      payload: { invoice: { pattern: "N-{SEQ:5}", resetPolicy: "never" } },
    });
    // Numbers N-00001..3 already exist (e.g. imported) while the counter is still at 0.
    for (const sequence of [1, 2, 3]) {
      await Invoice.create({
        ...invoicePayload(alpha, alpha.ownerId)(`N-0000${sequence}`),
        companyId: alpha.companyId,
        invoiceNumberYear: YEAR - 1,
        invoiceNumberSequence: sequence,
        invoiceNumberPattern: "N-{SEQ:5}",
      });
    }

    const error = await issue(alpha).catch((caught: unknown) => caught);
    expect(isNumberingConflictError(error)).toBe(true);
  });
});

describe("routes", () => {
  it("GET/PUT /api/settings/numbering and the next-number previews use the company format", async () => {
    const { GET, PUT } = await import("@/app/api/settings/numbering/route");
    const { GET: nextInvoice } = await import("@/app/api/invoices/next-number/route");
    const { GET: nextQuote } = await import("@/app/api/quotes/next-number/route");
    const alpha = await seedCompany("Alpha");
    session.user = alpha.ownerSession;
    await issue(alpha);

    const put = await PUT(
      putRequest({
        companyId: String(new mongoose.Types.ObjectId()),
        invoice: { pattern: "F{YY}/{SEQ:5}", resetPolicy: "yearly" },
        quote: { pattern: "D{YY}-{SEQ:4}", resetPolicy: "yearly" },
      })
    );
    expect(put.status).toBe(200);
    const body = await put.json();
    expect(body.invoice).toMatchObject({
      pattern: "F{YY}/{SEQ:5}",
      resetPolicy: "yearly",
      nextNumber: `F${YY}/00002`,
      examples: [`F${YY}/00002`, `F${YY}/00003`, `F${YY}/00004`],
    });
    expect(body.quote.nextNumber).toBe(`D${YY}-0001`);
    expect(body.history).toHaveLength(2);
    expect(body.history[0].changedByName).toBe(alpha.ownerSession.name);

    const get = await (await GET()).json();
    expect(get.invoice.nextNumber).toBe(`F${YY}/00002`);
    expect(await (await nextInvoice()).json()).toEqual({ invoiceNumber: `F${YY}/00002` });
    expect(await (await nextQuote()).json()).toEqual({ quoteNumber: `D${YY}-0001` });

    const invalid = await PUT(putRequest({ invoice: { pattern: "F{SEQ:5}{SEQ:2}", resetPolicy: "never" } }));
    expect(invalid.status).toBe(400);
    const invalidBody = await invalid.json();
    expect(invalidBody.errors[0]).toMatchObject({ field: "invoice.pattern" });
    expect(invalidBody.errors[0].message).toContain("numbering.sequenceDuplicate");
  });
});
