/**
 * M01/B5: invoice numbers come from the per-company atomic Counter "invoice:<year>".
 * Unique and continuous per company (legal requirement), whoever creates the invoice.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Counter from "@/db/models/Counter";
import Invoice from "@/db/models/Invoice";
import { peekSequence } from "@/db/repository/counter";
import { createInvoiceWithUniqueNumber, invoiceCounterKey, previewNextInvoiceNumber } from "@/lib/invoice-number";
import { makeClient, makeCompany, makeInvoice, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () =>
    session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" };
  return { default: getMe, useMe: getMe };
});

const YEAR = 2026;

type Seeded = {
  companyId: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  managerId: mongoose.Types.ObjectId;
  client: Awaited<ReturnType<typeof makeClient>>;
  ownerSession: SessionUser;
};

async function seedCompany(name: string): Promise<Seeded> {
  const company = await makeCompany({ name });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  const manager = await makeUser({ companyId: company._id, role: "manager" });
  await setCompanyOwner(company._id, owner._id);
  const client = await makeClient({ userId: owner._id, companyId: company._id });
  return {
    companyId: company._id,
    ownerId: owner._id,
    managerId: manager._id,
    client,
    ownerSession: {
      id: String(owner._id),
      name: owner.name,
      email: owner.email,
      role: "administrator",
      companyId: String(company._id),
    },
  };
}

function payloadFor(seeded: Seeded, userId: mongoose.Types.ObjectId) {
  return (invoiceNumber: string) => ({
    userId,
    invoiceNumber,
    date: new Date(`${YEAR}-12-01T09:00:00.000Z`),
    dueDate: new Date(`${YEAR}-12-31T09:00:00.000Z`),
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

beforeAll(async () => {
  await startMongo();
  await Invoice.init();
  await Counter.init();
}, 120_000);

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  session.user = null;
});

describe("invoice numbering (Counter invoice:<year>)", () => {
  it("50 concurrent issues by mixed users of one company produce FAC-2026-001..050, unique and continuous", async () => {
    const alpha = await seedCompany("Alpha");

    const created = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        createInvoiceWithUniqueNumber({
          companyId: alpha.companyId,
          year: YEAR,
          payloadFactory: payloadFor(alpha, index % 2 === 0 ? alpha.ownerId : alpha.managerId),
        })
      )
    );

    const numbers = created.map((invoice) => invoice.invoiceNumber).sort();
    const expected = Array.from({ length: 50 }, (_, index) => `FAC-${YEAR}-${String(index + 1).padStart(3, "0")}`);
    expect(numbers).toEqual(expected);
    expect(new Set(numbers).size).toBe(50);
    expect(created.every((invoice) => String(invoice.companyId) === String(alpha.companyId))).toBe(true);
    expect(await peekSequence({ companyId: alpha.companyId, key: invoiceCounterKey(YEAR) })).toBe(50);
  });

  it("another company starts at 001 independently", async () => {
    const alpha = await seedCompany("Alpha");
    const beta = await seedCompany("Beta");

    for (let index = 0; index < 3; index += 1) {
      await createInvoiceWithUniqueNumber({ companyId: alpha.companyId, year: YEAR, payloadFactory: payloadFor(alpha, alpha.ownerId) });
    }
    const betaFirst = await createInvoiceWithUniqueNumber({
      companyId: beta.companyId,
      year: YEAR,
      payloadFactory: payloadFor(beta, beta.ownerId),
    });

    expect(betaFirst.invoiceNumber).toBe(`FAC-${YEAR}-001`);
    expect(String(betaFirst.companyId)).toBe(String(beta.companyId));
  });

  it("resolves the company from the creating user when no companyId is given", async () => {
    const alpha = await seedCompany("Alpha");
    const created = await createInvoiceWithUniqueNumber({
      userId: alpha.managerId,
      year: YEAR,
      payloadFactory: payloadFor(alpha, alpha.managerId),
    });
    expect(String(created.companyId)).toBe(String(alpha.companyId));
    expect(created.invoiceNumber).toBe(`FAC-${YEAR}-001`);
  });

  it("ignores a companyId in the payload and always uses the resolved company", async () => {
    const alpha = await seedCompany("Alpha");
    const beta = await seedCompany("Beta");
    const created = await createInvoiceWithUniqueNumber({
      companyId: alpha.companyId,
      year: YEAR,
      payloadFactory: (invoiceNumber) => ({ ...payloadFor(alpha, alpha.ownerId)(invoiceNumber), companyId: beta.companyId }),
    });
    expect(String(created.companyId)).toBe(String(alpha.companyId));
  });

  it("self-heals when invoices already exist but the counter was never seeded", async () => {
    const alpha = await seedCompany("Alpha");
    for (const sequence of [1, 2, 3]) {
      await makeInvoice({ userId: alpha.ownerId, companyId: alpha.companyId, client: alpha.client, sequence, year: YEAR });
    }
    expect(await peekSequence({ companyId: alpha.companyId, key: invoiceCounterKey(YEAR) })).toBe(0);

    const created = await createInvoiceWithUniqueNumber({
      companyId: alpha.companyId,
      year: YEAR,
      payloadFactory: payloadFor(alpha, alpha.managerId),
    });

    expect(created.invoiceNumber).toBe(`FAC-${YEAR}-004`);
    expect(await peekSequence({ companyId: alpha.companyId, key: invoiceCounterKey(YEAR) })).toBe(4);
  });

  it("preview returns peek + 1 and never consumes a number", async () => {
    const alpha = await seedCompany("Alpha");
    expect(await previewNextInvoiceNumber(alpha.companyId, YEAR)).toBe(`FAC-${YEAR}-001`);
    expect(await previewNextInvoiceNumber(alpha.companyId, YEAR)).toBe(`FAC-${YEAR}-001`);

    await createInvoiceWithUniqueNumber({ companyId: alpha.companyId, year: YEAR, payloadFactory: payloadFor(alpha, alpha.ownerId) });
    expect(await previewNextInvoiceNumber(alpha.companyId, YEAR)).toBe(`FAC-${YEAR}-002`);
  });

  it("GET /api/invoices/next-number previews without consuming, POST /api/invoices then uses that number", async () => {
    const { GET: nextNumber } = await import("@/app/api/invoices/next-number/route");
    const { POST: createInvoice } = await import("@/app/api/invoices/route");
    const alpha = await seedCompany("Alpha");
    session.user = alpha.ownerSession;
    const year = new Date().getFullYear();

    const first = await (await nextNumber()).json();
    const second = await (await nextNumber()).json();
    expect(first).toEqual({ invoiceNumber: `FAC-${year}-001` });
    expect(second).toEqual(first);

    const response = await createInvoice(
      new NextRequest("http://localhost/api/invoices", {
        method: "POST",
        body: JSON.stringify({
          clientId: String(alpha.client._id),
          subject: "Works",
          dueDate: "2099-01-31",
          lineItems: [{ name: "Labour", quantity: 1, unitPriceExcludingTax: 10000, vatRate: 17 }],
        }),
      })
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    // Client report 17 Dec 2026 (I8): created as a draft; the previewed number is given when it is issued.
    expect(body.data.invoiceNumber).toMatch(/^DRAFT-/);
    const { POST: issueInvoiceRoute } = await import("@/app/api/invoices/[id]/issue/route");
    const issued = await issueInvoiceRoute(
      new NextRequest(`http://localhost/api/invoices/${body.data._id}/issue`, { method: "POST", body: JSON.stringify({ confirmMissingAddress: true }) }),
      { params: Promise.resolve({ id: String(body.data._id) }) }
    );
    expect(issued.status).toBe(200);
    expect((await issued.json()).data.invoiceNumber).toBe(`FAC-${year}-001`);

    const stored = await Invoice.findOne({ _id: body.data._id, companyId: alpha.companyId }).lean();
    expect(stored?.invoiceNumber).toBe(`FAC-${year}-001`);
  });
});
