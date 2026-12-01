/**
 * M01/B5: quote numbers come from the atomic per-company Counter (`quote:<year>`):
 * continuous and unique per company under concurrency, independent between companies,
 * previews never consume a number, and an unseeded counter self-heals past existing numbers.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import QuoteSequence from "@/db/models/QuoteSequence";
import { peekSequence } from "@/db/repository/counter";
import { createQuote, previewNextQuoteNumber } from "@/db/repository/quote";
import type { TenantScope } from "@/lib/tenant";
import { makeClient, makeCompany, makeQuote, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const YEAR = new Date().getFullYear();
const number = (sequence: number) => `DEV-${YEAR}-${String(sequence).padStart(3, "0")}`;

type Tenant = { scope: TenantScope; ownerId: string; managerId: string; clientId: string };

async function seedTenant(name: string): Promise<Tenant> {
  const company = await makeCompany({ name });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  const manager = await makeUser({ companyId: company._id, role: "manager" });
  await setCompanyOwner(company._id, owner._id);
  const client = await makeClient({ userId: owner._id, companyId: company._id });
  return {
    scope: { companyId: company._id as mongoose.Types.ObjectId, companyUserIds: [owner._id, manager._id] },
    ownerId: String(owner._id),
    managerId: String(manager._id),
    clientId: String(client._id),
  };
}

async function create(tenant: Tenant, userId: string) {
  const result = await createQuote(
    userId,
    { clientId: tenant.clientId, lineItems: [{ name: "Work", quantity: 1, unitPriceExcludingTax: 1000, discountPercentage: 0, vatRate: 17 }] } as never,
    tenant.scope,
    String(tenant.scope.companyId)
  );
  if (result.kind !== "ok") throw new Error(`createQuote failed: ${result.kind}`);
  return result.quote.quoteNumber;
}

let alpha: Tenant;
let beta: Tenant;

beforeAll(async () => {
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  alpha = await seedTenant("Alpha Numbering");
  beta = await seedTenant("Beta Numbering");
});

describe("per-company quote numbering", () => {
  it("50 concurrent quotes by mixed users of one company get DEV-<year>-001..050, continuous and unique", async () => {
    const numbers = await Promise.all(
      Array.from({ length: 50 }, (_, index) => create(alpha, index % 2 === 0 ? alpha.ownerId : alpha.managerId))
    );
    expect(new Set(numbers).size).toBe(50);
    expect([...numbers].sort()).toEqual(Array.from({ length: 50 }, (_, index) => number(index + 1)));
    expect(await peekSequence({ companyId: alpha.scope.companyId, key: `quote:${YEAR}` })).toBe(50);
  });

  it("another company starts its own sequence at 001", async () => {
    await create(alpha, alpha.ownerId);
    await create(alpha, alpha.managerId);
    expect(await create(beta, beta.managerId)).toBe(number(1));
  });

  it("the preview does not consume a number", async () => {
    await create(alpha, alpha.ownerId);
    expect(await previewNextQuoteNumber(alpha.scope.companyId)).toBe(number(2));
    expect(await previewNextQuoteNumber(alpha.scope.companyId)).toBe(number(2));
    expect(await create(alpha, alpha.managerId)).toBe(number(2));
  });

  it("self-heals an unseeded counter past numbers that already exist", async () => {
    const client = { _id: new mongoose.Types.ObjectId(alpha.clientId), fullName: "Existing", email: "e@client.test" };
    await makeQuote({ userId: alpha.ownerId, companyId: alpha.scope.companyId, client, sequence: 1, year: YEAR });
    await makeQuote({ userId: alpha.managerId, companyId: alpha.scope.companyId, client, sequence: 7, year: YEAR });

    expect(await create(alpha, alpha.ownerId)).toBe(number(8));
    expect(await create(alpha, alpha.managerId)).toBe(number(9));
    expect(await peekSequence({ companyId: alpha.scope.companyId, key: `quote:${YEAR}` })).toBe(9);
  });

  it("keeps the legacy QuoteSequence row of the company owner in step (rollback safety)", async () => {
    await create(alpha, alpha.managerId);
    await create(alpha, alpha.managerId);
    const legacy = await QuoteSequence.findOne({ user: alpha.ownerId, year: YEAR }).lean<{ lastCounter: number; companyId?: unknown }>();
    expect(legacy?.lastCounter).toBe(2);
    expect(String(legacy?.companyId)).toBe(String(alpha.scope.companyId));
  });
});
