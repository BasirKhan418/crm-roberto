/**
 * M09/B4 (T2): Super Admin commercial repositories (db/repository/{admin-modules,admin-plans,subscriptions}.ts):
 * - modules: price change → priceHistory (new prices, who, when) + audit old → new; same prices → no history; core
 *   cannot be deactivated / re-categorised; dependsOn unknown (400), self (409), cycle (409, also through the code
 *   catalogue: businessCenter → construction → businessCenter); a code module without a DB row is inserted on PATCH;
 * - plans: core / unknown modules refused; DELETE in use → 409 with the count; unused → isActive false (idempotent);
 * - subscriptions: a legacy company gets its licence on the first PATCH (history "created" + one entry per change,
 *   audit, invalidate); M09-D11 storage quota raised (never lowered); invalid transition → 409 and nothing written;
 *   suspend → Company suspended + members blocked, reactivate → exactly those members restored; overrides / add-ons
 *   by key; preview never saves (documents, history, audit, Company unchanged);
 * - overview rows (legacy + licence, filters, users / storage, CSV);
 * - every mutation calls invalidateEntitlements (catalogue: no argument; licence: the company id).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invalidations = vi.hoisted(() => ({ calls: [] as Array<string | null> }));
vi.mock("@/lib/modules/entitlements", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/modules/entitlements")>();
  return {
    ...original,
    invalidateEntitlements: vi.fn(async (companyId?: unknown) => {
      invalidations.calls.push(companyId ? String(companyId) : null);
      await original.invalidateEntitlements(companyId as string | undefined);
    }),
  };
});

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import Plan from "@/db/models/Plan";
import User from "@/db/models/User";
import { CommercialError, PLATFORM_AUDIT_COMPANY_ID } from "@/db/repository/admin-commercial-common";
import { createModule, findDependencyCycle, getModule, listModules, updateModule } from "@/db/repository/admin-modules";
import { createPlan, deactivatePlan, listPlans, updatePlan } from "@/db/repository/admin-plans";
import { getSubscriptionDetail, listSubscriptionOverview, previewSubscriptionChange, updateSubscription } from "@/db/repository/subscriptions";
import { subscriptionOverviewCsv } from "@/lib/modules/commercial-http";
import { getCompanyEntitlements } from "@/lib/modules/entitlements";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeCompany, makeCompanyUsage, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { subscriptionChangeSchema } from "@/validators/admin-commercial.schema";

const ADMIN = new mongoose.Types.ObjectId().toString();
const actor = { adminId: ADMIN, ipAddress: "203.0.113.9" };
const change = (body: unknown) => subscriptionChangeSchema.parse(body);

async function rejects(promise: Promise<unknown>, status: number, key: string): Promise<CommercialError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  );
  expect(error, `expected ${status} ${key}`).toBeInstanceOf(CommercialError);
  const commercial = error as CommercialError;
  expect({ status: commercial.status, key: commercial.i18nKey }).toEqual({ status, key });
  return commercial;
}

async function companyWithMembers() {
  const owner = new mongoose.Types.ObjectId();
  const company = await makeCompany({ ownerUserId: owner, featureFlags: { expenses: true, tickets: true, construction: false } });
  const admin = await makeUser({ _id: owner, companyId: company._id, role: "administrator" });
  const manager = await makeUser({ companyId: company._id, role: "manager" });
  const alreadySuspended = await makeUser({ companyId: company._id, role: "standard_user", accountStatus: "suspended" });
  return { company, companyId: String(company._id), admin, manager, alreadySuspended };
}

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await Promise.all([ModuleDefinition.init(), Plan.init(), CompanySubscription.init()]);
  await seedModulesAndPlans();
  invalidations.calls.length = 0;
});

describe("modules", () => {
  it("a price change pushes the new prices to priceHistory, is audited old → new and invalidates every company", async () => {
    const row = await updateModule("construction", { prices: { monthlyCents: 4900, yearlyCents: 49_000 } }, actor);
    expect(row.prices).toEqual({ monthlyCents: 4900, yearlyCents: 49_000, currency: "EUR" });
    expect(row.priceHistory).toHaveLength(1);
    expect(row.priceHistory[0]).toMatchObject({ monthlyCents: 4900, yearlyCents: 49_000, changedBy: ADMIN });
    expect(invalidations.calls).toEqual([null]);

    const again = await updateModule("construction", { prices: { monthlyCents: 5900 } }, actor);
    expect(again.prices).toMatchObject({ monthlyCents: 5900, yearlyCents: 49_000 });
    expect(again.priceHistory.map((entry) => entry.monthlyCents)).toEqual([4900, 5900]);

    const unchanged = await updateModule("construction", { prices: { monthlyCents: 5900 }, trialDays: 30 }, actor);
    expect(unchanged.priceHistory).toHaveLength(2);
    expect(unchanged.trialDays).toBe(30);

    const audits = await AuditLog.find({ entityType: "module", entityId: "construction" }).sort({ performedAt: 1, _id: 1 }).lean<Array<Record<string, any>>>(); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(audits).toHaveLength(3);
    expect(String(audits[0].companyId)).toBe(PLATFORM_AUDIT_COMPANY_ID);
    expect(String(audits[0].performedBy)).toBe(ADMIN);
    expect(audits[0].ipAddress).toBe("203.0.113.9");
    expect(audits[0].oldValue.prices).toMatchObject({ monthlyCents: null, yearlyCents: null });
    expect(audits[0].newValue.prices).toMatchObject({ monthlyCents: 4900, yearlyCents: 49_000 });
    expect(invalidations.calls).toEqual([null, null, null]);
  });

  it("core modules cannot be deactivated nor re-categorised (nothing written); other fields stay editable", async () => {
    await rejects(updateModule("clients", { isActive: false }, actor), 409, "adminCommercial.errors.coreModuleLocked");
    await rejects(updateModule("invoices", { category: "premium" }, actor), 409, "adminCommercial.errors.coreModuleLocked");
    expect(await ModuleDefinition.findOne({ key: "clients" }).select("isActive").lean()).toMatchObject({ isActive: true });
    expect(await AuditLog.countDocuments({ entityType: "module" })).toBe(0);
    expect(invalidations.calls).toEqual([]);
    const renamed = await updateModule("clients", { name: { en: "Customers", fr: "Clients" } }, actor);
    expect(renamed).toMatchObject({ category: "core", isActive: true, name: { en: "Customers" } });
  });

  it("dependsOn: unknown 400, self 409, cycle 409 (also through the code catalogue); nothing written", async () => {
    await createModule({ key: "fleetBase", name: { en: "Fleet", fr: "Flotte" }, category: "addon" }, actor);
    await createModule({ key: "fleetGps", name: { en: "GPS", fr: "GPS" }, category: "premium", dependsOn: ["fleetBase"] }, actor);
    await rejects(updateModule("fleetBase", { dependsOn: ["nothingHere"] }, actor), 400, "adminCommercial.errors.unknownDependency");
    await rejects(updateModule("fleetBase", { dependsOn: ["fleetBase"] }, actor), 409, "adminCommercial.errors.selfDependency");
    const cycle = await rejects(updateModule("fleetBase", { dependsOn: ["fleetGps"] }, actor), 409, "adminCommercial.errors.dependencyCycle");
    expect(cycle.extra.cycle).toEqual(expect.arrayContaining(["fleetBase", "fleetGps"]));
    await rejects(updateModule("businessCenter", { dependsOn: ["construction"] }, actor), 409, "adminCommercial.errors.dependencyCycle");
    await rejects(createModule({ key: "loopy", name: { en: "L", fr: "L" }, category: "addon", dependsOn: ["loopy"] }, actor), 409, "adminCommercial.errors.selfDependency");
    expect(await ModuleDefinition.findOne({ key: "fleetBase" }).select("dependsOn").lean()).toMatchObject({ dependsOn: [] });
    expect(await ModuleDefinition.findOne({ key: "businessCenter" }).select("dependsOn").lean()).toMatchObject({ dependsOn: [] });
    // A valid edit passes.
    expect((await updateModule("fleetGps", { dependsOn: ["fleetBase", "construction"] }, actor)).dependsOn).toEqual(["fleetBase", "construction"]);
  });

  it("findDependencyCycle finds direct, indirect and no cycles", () => {
    expect(findDependencyCycle(new Map([["a", { dependsOn: ["b"] }], ["b", { dependsOn: [] }]]))).toBeNull();
    expect(findDependencyCycle(new Map([["a", { dependsOn: ["b"] }], ["b", { dependsOn: ["c"] }], ["c", { dependsOn: ["a"] }]]))).toEqual(["a", "b", "c", "a"]);
    expect(findDependencyCycle(new Map([["a", { dependsOn: ["missing"] }]]))).toBeNull();
  });

  it("create refuses an existing key (catalogue or DB); list includes code modules not seeded; PATCH inserts them", async () => {
    await rejects(createModule({ key: "expenses", name: { en: "E", fr: "D" }, category: "addon" }, actor), 409, "adminCommercial.errors.moduleExists");
    await ModuleDefinition.deleteOne({ key: "tickets" });
    const listed = await listModules();
    expect(listed.find((row) => row.key === "tickets")).toMatchObject({ persisted: false, category: "addon" });
    expect(listed.filter((row) => row.category === "core")).toHaveLength(8);
    const updated = await updateModule("tickets", { visibility: "private" }, actor);
    expect(updated).toMatchObject({ persisted: true, visibility: "private", moduleKeys: ["tickets"] });
    expect(await getModule("unknownModule")).toBeNull();
    await rejects(updateModule("unknownModule", { isActive: false }, actor), 404, "adminCommercial.errors.moduleNotFound");
  });

  it("companiesUsing counts plan, add-on and forced-on licences, not forced-off ones", async () => {
    const [a, b, c] = await Promise.all([makeCompany(), makeCompany(), makeCompany()]);
    await CompanySubscription.create([
      { companyId: a._id, planKey: "business" },
      { companyId: b._id, planKey: "starter", addons: [{ moduleKey: "construction" }] },
      { companyId: c._id, planKey: "business", overrides: [{ moduleKey: "construction", enabled: false, reason: "test" }] },
    ]);
    const rows = await listModules();
    expect(rows.find((row) => row.key === "construction")?.companiesUsing).toBe(2);
    expect(rows.find((row) => row.key === "expenses")?.companiesUsing).toBe(3);
  });
});

describe("plans", () => {
  it("create: core or unknown modules refused; prices recorded; audit + invalidate", async () => {
    await rejects(createPlan({ key: "corePlan", name: { en: "C", fr: "C" }, includedModuleKeys: ["clients"] }, actor), 409, "adminCommercial.errors.coreModuleNotSellable");
    await rejects(createPlan({ key: "ghostPlan", name: { en: "G", fr: "G" }, includedModuleKeys: ["ghost"] }, actor), 400, "adminCommercial.errors.unknownModule");
    await rejects(createPlan({ key: "starter", name: { en: "S", fr: "S" } }, actor), 409, "adminCommercial.errors.planExists");
    expect(invalidations.calls).toEqual([]);
    const plan = await createPlan({ key: "proTest", name: { en: "Pro test", fr: "Pro test" }, includedModuleKeys: ["expenses", "businessCenter"], limits: { maxUsers: 5, storageGb: 20 }, prices: { monthlyCents: 2900 } }, actor);
    expect(plan).toMatchObject({ key: "proTest", trialDays: 14, limits: { maxUsers: 5, storageGb: 20 }, prices: { monthlyCents: 2900, yearlyCents: null }, companiesUsing: 0 });
    expect(plan.priceHistory).toHaveLength(1);
    expect(await AuditLog.countDocuments({ entityType: "plan", entityId: "proTest", action: "created" })).toBe(1);
    expect(invalidations.calls).toEqual([null]);
    const edited = await updatePlan("proTest", { prices: { yearlyCents: 29_000 }, limits: { maxUsers: null } }, actor);
    expect(edited).toMatchObject({ limits: { maxUsers: null, storageGb: 20 }, prices: { monthlyCents: 2900, yearlyCents: 29_000 } });
    expect(edited.priceHistory).toHaveLength(2);
  });

  it("DELETE in use → 409 with the count (also PATCH isActive false); unused → isActive false, idempotent", async () => {
    const [a, b] = await Promise.all([makeCompany(), makeCompany()]);
    await CompanySubscription.create([{ companyId: a._id, planKey: "pro" }, { companyId: b._id, planKey: "pro" }]);
    const inUse = await rejects(deactivatePlan("pro", actor), 409, "adminCommercial.errors.planInUse");
    expect(inUse.extra).toEqual({ count: 2 });
    await rejects(updatePlan("pro", { isActive: false }, actor), 409, "adminCommercial.errors.planInUse");
    expect(await Plan.findOne({ key: "pro" }).select("isActive").lean()).toMatchObject({ isActive: true });

    const off = await deactivatePlan("business", actor);
    expect(off.isActive).toBe(false);
    expect(await AuditLog.countDocuments({ entityType: "plan", entityId: "business", action: "deactivated" })).toBe(1);
    expect((await deactivatePlan("business", actor)).isActive).toBe(false);
    expect(await AuditLog.countDocuments({ entityType: "plan", entityId: "business", action: "deactivated" })).toBe(1);
    await rejects(deactivatePlan("nope", actor), 404, "adminCommercial.errors.planNotFound");
    expect((await listPlans()).find((row) => row.key === "pro")?.companiesUsing).toBe(2);
  });
});

describe("subscriptions", () => {
  it("a legacy company gets its licence on the first PATCH: history, audit, invalidate, storage quota raised (M09-D11)", async () => {
    const { companyId } = await companyWithMembers();
    const before = await getSubscriptionDetail(companyId);
    expect(before.subscription).toBeNull();
    expect(before.entitlements?.source).toBe("legacy");

    const detail = await updateSubscription(companyId, change({ planKey: "business", billingCycle: "monthly", extraUsers: 2 }), actor);
    expect(detail.subscription).toMatchObject({ planKey: "business", billingCycle: "monthly", status: "active", extraUsers: 2, source: "manual" });
    expect(detail.subscription!.history.map((entry: { action: string }) => entry.action)).toEqual(["created", "plan_changed", "billing_cycle_changed", "extraUsers_changed"]);
    expect(detail.entitlements).toMatchObject({ source: "subscription", limits: { maxUsers: 32, storageGb: 100 } });
    expect(detail.entitlements?.featureFlags.construction).toBe(true);
    expect(await AuditLog.countDocuments({ entityType: "subscription", entityId: companyId, action: "created" })).toBe(1);
    expect(invalidations.calls).toContain(companyId);
    // M09-D11: the M06 quota (10 GB default) is raised to the licence's 100 GB, audited.
    expect(await Company.findOne({ _id: companyId }).select("quotas").lean()).toMatchObject({ quotas: { storageGb: 100 } });
    expect(await AuditLog.countDocuments({ companyId, fieldName: "company.quotas" })).toBe(1);

    // Downgrade: the quota is never lowered by the licence.
    await updateSubscription(companyId, change({ planKey: "starter" }), actor);
    expect(await Company.findOne({ _id: companyId }).select("quotas").lean()).toMatchObject({ quotas: { storageGb: 100 } });
    // A no-op PATCH writes nothing.
    const audits = await AuditLog.countDocuments({ entityType: "subscription" });
    await updateSubscription(companyId, change({ planKey: "starter", graceDays: 14 }), actor);
    expect(await AuditLog.countDocuments({ entityType: "subscription" })).toBe(audits);
  });

  it("unknown / inactive plan, unknown / core module keys are refused and nothing is written", async () => {
    const { companyId } = await companyWithMembers();
    await rejects(updateSubscription(companyId, change({ planKey: "ghost" }), actor), 400, "adminCommercial.errors.unknownPlan");
    await Plan.updateOne({ key: "pro" }, { $set: { isActive: false } });
    await rejects(updateSubscription(companyId, change({ planKey: "pro" }), actor), 409, "adminCommercial.errors.planInactive");
    await rejects(updateSubscription(companyId, change({ addAddons: [{ moduleKey: "ghostModule" }] }), actor), 400, "adminCommercial.errors.unknownModule");
    await rejects(updateSubscription(companyId, change({ setOverrides: [{ moduleKey: "clients", enabled: false, reason: "no" }] }), actor), 409, "adminCommercial.errors.coreModuleNotSellable");
    await rejects(updateSubscription(new mongoose.Types.ObjectId().toString(), change({ planKey: "starter" }), actor), 404, "adminCommercial.errors.companyNotFound");
    expect(await CompanySubscription.countDocuments({})).toBe(0);
    expect(invalidations.calls).toEqual([]);
  });

  it("state machine: invalid → 409 with the allowed moves (nothing written); suspend ↔ reactivate keeps Company.status and members in sync", async () => {
    const { companyId, admin, manager, alreadySuspended } = await companyWithMembers();
    await updateSubscription(companyId, change({ planKey: "business", status: "past_due" }), actor);
    const invalid = await rejects(updateSubscription(companyId, change({ status: "cancelled" }), actor), 409, "adminCommercial.errors.invalidTransition");
    expect(invalid.extra).toEqual({ from: "past_due", to: "cancelled", allowed: ["active", "grace", "suspended"] });
    const historyLength = (await CompanySubscription.findOne({ companyId }).lean<{ history: unknown[] }>())!.history.length;

    const suspended = await updateSubscription(companyId, change({ status: "suspended", statusReason: "unpaid" }), actor);
    expect(suspended.subscription).toMatchObject({ status: "suspended" });
    expect(suspended.subscription!.suspendedAt).toBeTruthy();
    expect(suspended.subscription!.history).toHaveLength(historyLength + 1);
    expect(suspended.company.status).toBe("suspended");
    expect(suspended.entitlements?.suspended).toBe(true);
    expect(suspended.allowedTransitions).toEqual(["active"]);
    expect(await User.find({ companyId }).select("account_status").lean()).toEqual(expect.arrayContaining([expect.objectContaining({ account_status: "suspended" })]));
    expect((await User.findOne({ _id: admin._id }).lean<{ account_status: string }>())!.account_status).toBe("suspended");
    const stored = await CompanySubscription.findOne({ companyId }).select("suspendedUserIds").lean<{ suspendedUserIds: mongoose.Types.ObjectId[] }>();
    expect(stored!.suspendedUserIds.map(String).sort()).toEqual([String(admin._id), String(manager._id)].sort());
    expect(await AuditLog.countDocuments({ companyId, fieldName: "company.status", newValue: "suspended" })).toBe(1);

    await rejects(updateSubscription(companyId, change({ status: "past_due" }), actor), 409, "adminCommercial.errors.invalidTransition");
    const reactivated = await updateSubscription(companyId, change({ status: "active" }), actor);
    expect(reactivated.company.status).toBe("active");
    expect(reactivated.subscription).toMatchObject({ status: "active", suspendedAt: null, suspendedUserIds: [] });
    expect((await User.findOne({ _id: admin._id }).lean<{ account_status: string }>())!.account_status).toBe("active");
    expect((await User.findOne({ _id: manager._id }).lean<{ account_status: string }>())!.account_status).toBe("active");
    // Suspended on purpose before the licence suspension: stays suspended.
    expect((await User.findOne({ _id: alreadySuspended._id }).lean<{ account_status: string }>())!.account_status).toBe("suspended");
    expect(await AuditLog.countDocuments({ entityType: "subscription", entityId: companyId, action: "status_changed" })).toBe(2);
  });

  it("cancel sets cancelledAt / cancelAt / reason; reactivating clears them; a new end date on a cancelled licence is recorded", async () => {
    const { companyId } = await companyWithMembers();
    await updateSubscription(companyId, change({ planKey: "pro" }), actor);
    const cancelAt = "2027-01-31T00:00:00.000Z";
    const cancelled = await updateSubscription(companyId, change({ cancel: { cancelAt, reason: "closing down" } }), actor);
    expect(cancelled.subscription).toMatchObject({ status: "cancelled", cancellationReason: "closing down" });
    expect(new Date(cancelled.subscription!.cancelAt).toISOString()).toBe(cancelAt);
    expect(cancelled.subscription!.cancelledAt).toBeTruthy();
    expect(cancelled.entitlements?.cancelledInGrace).toBe(true);

    const moved = await updateSubscription(companyId, change({ cancel: { cancelAt: "2027-02-28T00:00:00.000Z", reason: "closing later" } }), actor);
    expect(moved.subscription!.history.at(-1)).toMatchObject({ action: "cancellation_changed" });
    expect(moved.subscription!.cancellationReason).toBe("closing later");

    const back = await updateSubscription(companyId, change({ status: "active" }), actor);
    expect(back.subscription).toMatchObject({ status: "active", cancelAt: null, cancelledAt: null, cancellationReason: null });
  });

  it("add-ons and overrides are edited by key; the entitlements follow (override off / on, add-on on)", async () => {
    const { companyId } = await companyWithMembers();
    await updateSubscription(companyId, change({ planKey: "business" }), actor);
    let detail = await updateSubscription(companyId, change({ setOverrides: [{ moduleKey: "construction", enabled: false, reason: "unpaid option" }] }), actor);
    expect(detail.entitlements?.modules.construction).toMatchObject({ entitled: false, reason: "override" });
    expect(detail.entitlements?.featureFlags.construction).toBe(false);
    expect((await getCompanyEntitlements(companyId))?.featureFlags.construction).toBe(false);
    detail = await updateSubscription(companyId, change({ removeOverrides: ["construction"], addAddons: [{ moduleKey: "voiceMessages", quantity: 2 }] }), actor);
    expect(detail.entitlements?.modules.construction.entitled).toBe(true);
    expect(detail.entitlements?.modules.voiceMessages).toMatchObject({ entitled: true, reason: "addon" });
    expect(detail.subscription!.addons).toEqual([expect.objectContaining({ moduleKey: "voiceMessages", quantity: 2, source: "manual" })]);
    detail = await updateSubscription(companyId, change({ addAddons: [{ moduleKey: "voiceMessages", quantity: 3 }] }), actor);
    expect(detail.subscription!.addons).toEqual([expect.objectContaining({ moduleKey: "voiceMessages", quantity: 3 })]);
    detail = await updateSubscription(companyId, change({ removeAddons: ["voiceMessages", "notThere"] }), actor);
    expect(detail.subscription!.addons).toEqual([]);
    const actions = detail.subscription!.history.map((entry: { action: string }) => entry.action);
    expect(actions).toEqual(expect.arrayContaining(["override_set", "override_removed", "addon_added", "addon_updated", "addon_removed"]));
  });

  it("preview resolves the change on a copy and NEVER saves (documents, history, audit, company untouched)", async () => {
    const { companyId } = await companyWithMembers();
    await updateSubscription(companyId, change({ planKey: "starter" }), actor);
    const snapshot = async () => ({
      subscription: await CompanySubscription.findOne({ companyId }).lean(),
      company: await Company.findOne({ _id: companyId }).lean(),
      audits: await AuditLog.countDocuments({}),
      users: await User.find({ companyId }).select("account_status").sort({ _id: 1 }).lean(),
    });
    const before = await snapshot();
    invalidations.calls.length = 0;

    const upgrade = await previewSubscriptionChange(companyId, change({ planKey: "business", extraUsers: 7 }), actor);
    expect(upgrade.saved).toBe(false);
    expect(upgrade.diff.gained).toEqual(expect.arrayContaining(["construction", "businessCenter", "customFields", "workflows", "financialDashboard"]));
    expect(upgrade.diff.lost).toEqual([]);
    expect(upgrade.diff.limits).toEqual({ maxUsers: { from: 3, to: 37 }, storageGb: { from: 5, to: 100 } });
    expect(upgrade.diff.changes.map((entry) => entry.action)).toEqual(["plan_changed", "extraUsers_changed"]);

    const suspend = await previewSubscriptionChange(companyId, change({ status: "suspended" }), actor);
    expect(suspend.after).toMatchObject({ suspended: true, entitledModuleKeys: [] });
    expect(suspend.diff.lost).toEqual(expect.arrayContaining(["clients", "expenses"]));
    const off = await previewSubscriptionChange(companyId, change({ setOverrides: [{ moduleKey: "expenses", enabled: false, reason: "trial" }] }), actor);
    expect(off.diff).toMatchObject({ gained: [], lost: ["expenses"] });
    await rejects(previewSubscriptionChange(companyId, change({ status: "grace" }), actor), 409, "adminCommercial.errors.invalidTransition");

    expect(await snapshot()).toEqual(before);
    expect(invalidations.calls).toEqual([]);
  });

  it("preview of a legacy company: today's legacy flags → the proposed licence (nothing created)", async () => {
    const { companyId } = await companyWithMembers();
    const preview = await previewSubscriptionChange(companyId, change({ planKey: "starter" }), actor);
    expect(preview.before?.source).toBe("legacy");
    expect(preview.after?.source).toBe("subscription");
    expect(preview.diff.lost).toEqual(expect.arrayContaining(["businessCenter", "customFields"]));
    expect(await CompanySubscription.countDocuments({ companyId })).toBe(0);
  });
});

describe("overview", () => {
  it("rows for licences and legacy companies; filters; users / storage used; CSV", async () => {
    const licensed = await companyWithMembers();
    const legacy = await companyWithMembers();
    await Company.updateOne({ _id: licensed.company._id }, { $set: { name: "Aaa Licensed", industryKey: "construction" } });
    await Company.updateOne({ _id: legacy.company._id }, { $set: { name: "Bbb Legacy" } });
    await updateSubscription(licensed.companyId, change({ planKey: "pro", status: "trialing", trialEndsAt: "2099-01-10T00:00:00.000Z" }), actor);
    const now = new Date();
    await makeCompanyUsage({ companyId: licensed.company._id, period: "2020-01", storageBytes: 5 * 1024 ** 3 });

    const all = await listSubscriptionOverview({}, { now });
    expect(all.pagination).toMatchObject({ page: 1, total: 2 });
    expect(all.items.map((row) => row.company.name)).toEqual(["Aaa Licensed", "Bbb Legacy"]);
    const row = all.items[0];
    expect(row).toMatchObject({
      companyId: licensed.companyId,
      company: { slug: expect.any(String), status: "active", industryKey: "construction" },
      planKey: "pro",
      planName: { en: "Pro", fr: "Pro" },
      source: "subscription",
      status: "trialing",
      users: { used: 2, limit: 10 },
      storage: { usedBytes: 5 * 1024 ** 3, limitGb: 25 },
    });
    expect(row.entitledModuleCount).toBeGreaterThan(5);
    expect(all.items[1]).toMatchObject({ source: "legacy", status: null, planKey: null, users: { used: 2, limit: null }, storage: { limitGb: 10 } });

    expect((await listSubscriptionOverview({ status: "legacy" }, { now })).items.map((item) => item.companyId)).toEqual([legacy.companyId]);
    expect((await listSubscriptionOverview({ status: "trialing", planKey: "pro" }, { now })).items).toHaveLength(1);
    expect((await listSubscriptionOverview({ planKey: "business" }, { now })).items).toHaveLength(0);
    expect((await listSubscriptionOverview({ search: "bbb" }, { now })).items.map((item) => item.companyId)).toEqual([legacy.companyId]);
    expect((await listSubscriptionOverview({ search: ".*" }, { now })).items).toHaveLength(0);
    expect((await listSubscriptionOverview({ sort: "name", order: "desc" }, { now })).items[0].companyId).toBe(legacy.companyId);
    expect((await listSubscriptionOverview({ expiringWithinDays: 30 }, { now })).items).toHaveLength(0);
    expect((await listSubscriptionOverview({ expiringWithinDays: 30 }, { now: new Date("2099-01-01T00:00:00.000Z") })).items).toHaveLength(1);
    expect((await listSubscriptionOverview({ limit: 1, page: 2 }, { now })).items.map((item) => item.companyId)).toEqual([legacy.companyId]);

    const csv = subscriptionOverviewCsv(all.items, "fr");
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const text = await csv.text();
    expect(text.split("\n")[0]).toContain("Entreprise");
    expect(text).toContain("Aaa Licensed");
    expect(text).toContain("legacy");
  });
});
