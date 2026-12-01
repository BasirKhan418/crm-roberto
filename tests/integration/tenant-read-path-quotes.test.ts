/**
 * M01/B5: quote read/update/delete paths are scoped by companyId (lib/tenant.ts companyScopeFilter).
 * Company B can never see or modify company A's quotes, with LEGACY_SCOPE_FALLBACK on and off.
 * A legacy quote without companyId (not migrated yet) is visible to its owner's company only in
 * fallback mode, and never to another company.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Quote from "@/db/models/Quote";
import {
  createQuote,
  deleteQuoteById,
  duplicateQuoteById,
  getQuoteById,
  listQuotes,
  updateQuoteById,
  updateQuoteStatusById,
} from "@/db/repository/quote";
import type { TenantScope } from "@/lib/tenant";
import { makeClient, makeCompany, makeQuote, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const ORIGINAL_FALLBACK = process.env.LEGACY_SCOPE_FALLBACK;

type Tenant = {
  scope: TenantScope;
  ownerId: string;
  managerId: string;
  clientId: string;
};

async function seedTenant(name: string): Promise<Tenant> {
  const company = await makeCompany({ name });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  const manager = await makeUser({ companyId: company._id, role: "manager" });
  await setCompanyOwner(company._id, owner._id);
  const client = await makeClient({ userId: owner._id, companyId: company._id, fullName: `${name} Client` });
  return {
    scope: { companyId: company._id as mongoose.Types.ObjectId, companyUserIds: [owner._id, manager._id] },
    ownerId: String(owner._id),
    managerId: String(manager._id),
    clientId: String(client._id),
  };
}

let alpha: Tenant;
let beta: Tenant;
let alphaQuoteId: string;
let alphaQuoteNumber: string;

beforeAll(async () => {
  await startMongo();
});

afterAll(async () => {
  if (ORIGINAL_FALLBACK === undefined) delete process.env.LEGACY_SCOPE_FALLBACK;
  else process.env.LEGACY_SCOPE_FALLBACK = ORIGINAL_FALLBACK;
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
  alpha = await seedTenant("Alpha Quotes");
  beta = await seedTenant("Beta Quotes");
  const client = { _id: new mongoose.Types.ObjectId(alpha.clientId), fullName: "Alpha Quotes Client", email: "a@client.test" };
  const quote = await makeQuote({ userId: alpha.managerId, companyId: alpha.scope.companyId, client, status: "sent", sequence: 1 });
  alphaQuoteId = String(quote._id);
  alphaQuoteNumber = String(quote.quoteNumber);
});

describe.each(["true", "false"])("LEGACY_SCOPE_FALLBACK=%s", (fallback) => {
  beforeEach(() => {
    process.env.LEGACY_SCOPE_FALLBACK = fallback;
  });

  it("listQuotes: company B sees none of company A's quotes (also with a search term)", async () => {
    const asBeta = await listQuotes(beta.scope, {});
    expect(asBeta.items.map((item) => item._id)).not.toContain(alphaQuoteId);
    expect(asBeta.total).toBe(0);

    const searchAsBeta = await listQuotes(beta.scope, { search: alphaQuoteNumber });
    expect(searchAsBeta.total).toBe(0);

    const searchAsAlpha = await listQuotes(alpha.scope, { search: alphaQuoteNumber });
    expect(searchAsAlpha.items.map((item) => item._id)).toEqual([alphaQuoteId]);
  });

  it("getQuoteById returns null for another company's quote", async () => {
    expect(await getQuoteById(beta.scope, alphaQuoteId)).toBeNull();
    expect((await getQuoteById(alpha.scope, alphaQuoteId))?._id).toBe(alphaQuoteId);
  });

  it("updateQuoteById cannot modify another company's quote", async () => {
    const result = await updateQuoteById(beta.scope, alphaQuoteId, { notes: "hacked" } as never);
    expect(result.kind).toBe("not-found");
    const stored = await Quote.findOne({ _id: alphaQuoteId }).lean<{ notes?: string | null }>();
    expect(stored?.notes ?? null).not.toBe("hacked");
  });

  it("updateQuoteById refuses a client of another company", async () => {
    const result = await updateQuoteById(alpha.scope, alphaQuoteId, { clientId: beta.clientId } as never);
    expect(result.kind).toBe("client-not-found");
  });

  it("updateQuoteStatusById cannot change another company's quote", async () => {
    const result = await updateQuoteStatusById(beta.scope, alphaQuoteId, { to: "accepted" } as never);
    expect(result.kind).toBe("not-found");
    const stored = await Quote.findOne({ _id: alphaQuoteId }).lean<{ status: string }>();
    expect(stored?.status).toBe("sent");
  });

  it("duplicateQuoteById cannot copy another company's quote", async () => {
    const before = await Quote.countDocuments({});
    const result = await duplicateQuoteById(beta.scope, alphaQuoteId, beta.ownerId);
    expect(result.kind).toBe("not-found");
    expect(await Quote.countDocuments({})).toBe(before);
  });

  it("deleteQuoteById cannot delete another company's quote", async () => {
    expect(await deleteQuoteById(beta.scope, alphaQuoteId)).toBeNull();
    expect(await Quote.countDocuments({ _id: alphaQuoteId })).toBe(1);
  });

  it("createQuote refuses a client of another company", async () => {
    const before = await Quote.countDocuments({});
    const result = await createQuote(
      beta.ownerId,
      { clientId: alpha.clientId, lineItems: [{ name: "X", quantity: 1, unitPriceExcludingTax: 100, discountPercentage: 0, vatRate: 17 }] } as never,
      beta.scope,
      String(beta.scope.companyId)
    );
    expect(result.kind).toBe("client-not-found");
    expect(await Quote.countDocuments({})).toBe(before);
  });

  it("a legacy quote without companyId is visible to its owner's company only in fallback mode, never to another company", async () => {
    const client = { _id: new mongoose.Types.ObjectId(alpha.clientId), fullName: "Alpha Quotes Client", email: "a@client.test" };
    const legacy = await makeQuote({ userId: alpha.ownerId, companyId: alpha.scope.companyId, client, sequence: 2 });
    await Quote.collection.updateOne({ _id: legacy._id }, { $set: { companyId: null } });
    const legacyId = String(legacy._id);

    expect(await getQuoteById(beta.scope, legacyId)).toBeNull();
    expect((await listQuotes(beta.scope, {})).items.map((item) => item._id)).not.toContain(legacyId);

    const visibleToAlpha = (await listQuotes(alpha.scope, {})).items.map((item) => item._id).includes(legacyId);
    expect(visibleToAlpha).toBe(fallback === "true");
    expect(Boolean(await getQuoteById(alpha.scope, legacyId))).toBe(fallback === "true");
  });
});
