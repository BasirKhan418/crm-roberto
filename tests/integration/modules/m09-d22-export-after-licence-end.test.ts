/**
 * M09-D22 (lead): M09 §4.5 contract "cancelled, after grace → API 403, data untouched, export ALLOWED". After the
 * licence ended only core modules remain (expenses, exports … off), but the read-only /api/exports routes are checked
 * against the flags the company had configured, so its data stays exportable. Never a bypass for: a company that
 * simply does not have `exports` (legacy or licence), a licence still running with exports forced off, or suspension.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as exportLookups } from "@/app/api/exports/lookups/route";
import { GET as listExpenses } from "@/app/api/expenses/route";

const DAY = 24 * 60 * 60 * 1000;
let T: Tenant;

async function licence(set: Record<string, unknown>) {
  await CompanySubscription.updateOne({ companyId: T.companyId }, { $set: { overrides: [], addons: [], ...set } }, { upsert: true });
  await invalidateEntitlements(T.companyId);
}
const lookups = async () => (await exportLookups()).status;
const expenses = async () => {
  const response = await listExpenses(request("http://localhost/api/expenses"));
  return { status: response.status, message: (await response.json()).message as string | undefined };
};

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await seedModulesAndPlans();
  T = await seedTenant("D22 export");
  session.user = T.admin;
});

describe("M09-D22 export after the licence ended", () => {
  it("cancelled after grace: expenses 403 'Feature disabled', exports still 200", async () => {
    await licence({ planKey: "business", status: "cancelled", billingCycle: "monthly", cancelAt: new Date(Date.now() - 2 * DAY), currentPeriodEnd: new Date(Date.now() - 2 * DAY) });
    expect(await expenses()).toEqual({ status: 403, message: "Feature disabled" });
    expect(await lookups()).toBe(200);
  });

  it("cancelled, still in its paid period: both allowed (control)", async () => {
    await licence({ planKey: "business", status: "cancelled", billingCycle: "monthly", cancelAt: new Date(Date.now() + 5 * DAY), currentPeriodEnd: new Date(Date.now() + 5 * DAY) });
    expect((await expenses()).status).toBe(200);
    expect(await lookups()).toBe(200);
  });

  it("an ended licence that never had exports gets no export", async () => {
    await licence({ planKey: "business", status: "cancelled", billingCycle: "monthly", cancelAt: new Date(Date.now() - 2 * DAY), overrides: [{ moduleKey: "exports", enabled: false, reason: "test: never had exports" }] });
    expect(await lookups()).toBe(403);
  });

  it("a running licence with exports forced off stays 403 (no bypass while active)", async () => {
    await licence({ planKey: "business", status: "active", overrides: [{ moduleKey: "exports", enabled: false, reason: "test: exports off" }] });
    expect(await lookups()).toBe(403);
  });

  it("legacy company without exports stays 403", async () => {
    await CompanySubscription.deleteMany({ companyId: T.companyId });
    await Company.updateOne({ _id: T.companyId }, { $set: { "featureFlags.exports": false } });
    await invalidateEntitlements(T.companyId);
    expect(await lookups()).toBe(403);
  });

  it("a suspended licence is never exported through this path", async () => {
    await licence({ planKey: "business", status: "suspended", cancelAt: new Date(Date.now() - 2 * DAY) });
    const response = await exportLookups();
    expect(response.status).toBe(403);
    expect((await response.json()).message).toBe("Company suspended");
  });
});
