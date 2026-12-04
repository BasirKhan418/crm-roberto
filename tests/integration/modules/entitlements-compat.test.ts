/**
 * M09/B2 + M09-D1 / D12 (agent A): backward compatibility of every feature reader with the entitlements.
 *
 * Three companies:
 *   L = legacy (no subscription), Company.featureFlags construction ON  → behaves exactly as before M09;
 *   S = Company.featureFlags construction ON but a subscription (plan business) with an override construction OFF
 *       → every reader must say OFF (the pre-M09 direct reads would have said ON);
 *   P = Company.featureFlags construction unset (OFF) but plan business → every reader must say ON.
 * Readers: authorizeCompanyRoute (+ additive `entitlements`), requireCompanyFeature / getCompanyFeatureFlags,
 * checkMe (featureFlags, hiddenModules, licence), the public-token flows (amendment, completion, external
 * participant), the construction crons (delivery risk, invoice schedule), and the M09-D1 admin flag writes / GETs.
 */
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import { resolvePublicAmendment } from "@/db/repository/amendment-public";
import { resolveCompletionToken } from "@/db/repository/completion-report";
import { resolveExternalToken } from "@/db/repository/external-participant";
import { getCompanyDetail, listCompanies, updateCompanyFeatureFlags } from "@/db/repository/super-admin";
import { generateExternalToken } from "@/lib/chat/token";
import { getCompanyFeatureFlags, requireCompanyFeature } from "@/lib/company-features";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { runDeliveryRiskPass } from "@/lib/cron/delivery-risk-pass";
import { runInvoiceSchedulePass } from "@/lib/cron/invoice-schedule-pass";
import { findCompaniesWithFeature, invalidateEntitlements } from "@/lib/modules/entitlements";
import { getCompanyQuotaOverview, updateCompanyQuotas } from "@/lib/usage/admin";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeAmendment, makeClient, makeCompany, makeCompletionReport, makeExternalParticipant, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const cookieJar: { token: string | null } = { token: null };
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "token" && cookieJar.token ? { value: cookieJar.token } : undefined), delete: () => undefined, set: () => undefined }),
}));

type World = { id: mongoose.Types.ObjectId; admin: SessionUser; tokens: { amendment: string; completion: string; external: string } };
let L: World;
let S: World;
let P: World;

const LEGACY_ON = { expenses: true, tickets: true, financialDashboard: true, accountantPortal: true, exports: true, advancedRoles: false, businessCenter: true, construction: true };

async function world(name: string, featureFlags: Record<string, boolean>, subscription?: { planKey: string; overrides?: Array<{ moduleKey: string; enabled: boolean }> }): Promise<World> {
  const company = await makeCompany({ name, featureFlags });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  const client = await makeClient({ userId: owner._id, companyId: company._id });
  const project = await makeProject({ companyId: company._id, createdBy: owner._id, clientId: client._id, number: `PRJ-${name}`, status: "in_progress" });
  const tokens = { amendment: generateExternalToken(), completion: generateExternalToken(), external: generateExternalToken() };
  await makeAmendment({ companyId: company._id, projectId: project._id, createdBy: owner._id, title: "Extra", status: "sent", token: tokens.amendment });
  await makeCompletionReport({ companyId: company._id, projectId: project._id, clientId: client._id, createdBy: owner._id, status: "sent", token: tokens.completion });
  await makeExternalParticipant({ companyId: company._id, projectId: project._id, invitedBy: owner._id, token: tokens.external, name: "Guest", email: `guest-${name}@example.test` });
  if (subscription) {
    await CompanySubscription.create({
      companyId: company._id,
      planKey: subscription.planKey,
      status: "active",
      overrides: (subscription.overrides ?? []).map((row) => ({ ...row, reason: "test" })),
    });
  }
  return { id: company._id, admin: { id: String(owner._id), name: owner.name, email: owner.email, role: "administrator", companyId: String(company._id) }, tokens };
}

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  await seedModulesAndPlans();
  await invalidateEntitlements();
  session.user = null;
  cookieJar.token = null;
  L = await world("legacy", LEGACY_ON);
  S = await world("sub-off", LEGACY_ON, { planKey: "business", overrides: [{ moduleKey: "construction", enabled: false }] });
  P = await world("plan-on", { ...LEGACY_ON, construction: false }, { planKey: "business" });
});

async function denial(result: { success: boolean; response?: Response }) {
  if (result.success || !result.response) return null;
  return { status: result.response.status, message: ((await result.response.json()) as { message: string }).message };
}

describe("authorizer and company-features from the entitlements", () => {
  it("feature gate: legacy ON, override OFF → 403 Feature disabled, plan ON; the auth object carries the entitlements", async () => {
    session.user = L.admin;
    const legacy = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "construction" });
    expect(legacy.success).toBe(true);
    if (legacy.success) {
      expect(legacy.company.featureFlags.construction).toBe(true);
      expect(legacy.entitlements).toMatchObject({ limits: { maxUsers: null, storageGb: null }, hiddenModuleKeys: [], licence: { status: "active", planKey: null } });
      expect(legacy.entitlements.modules.construction).toMatchObject({ entitled: true, reason: "legacy" });
    }

    session.user = S.admin;
    expect(await denial(await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "construction" }))).toEqual({ status: 403, message: "Feature disabled" });
    // Data routes without the feature keep working (hidden / disabled only gates the feature).
    expect((await authorizeCompanyRoute({ moduleKey: "clients", action: "view" })).success).toBe(true);

    session.user = P.admin;
    const plan = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "construction" });
    expect(plan.success).toBe(true);
    if (plan.success) {
      expect(plan.entitlements.modules.construction).toMatchObject({ entitled: true, reason: "plan" });
      expect(plan.entitlements.limits).toEqual({ maxUsers: 30, storageGb: 100 });
      expect(plan.entitlements.licence.planKey).toBe("business");
    }
  });

  it("a suspended subscription answers 403 Company suspended even while Company.status is active", async () => {
    await CompanySubscription.updateOne({ companyId: P.id }, { $set: { status: "suspended" } });
    await invalidateEntitlements(P.id);
    session.user = P.admin;
    expect(await denial(await authorizeCompanyRoute({ moduleKey: "clients", action: "view" }))).toEqual({ status: 403, message: "Company suspended" });
    expect(await requireCompanyFeature(String(P.id), "construction")).toEqual({ success: false, message: "Company suspended", status: 403 });
    // Suspension is reported as status; the flags stay those of the licence (as before M09 for a suspended company).
    const flags = await getCompanyFeatureFlags(String(P.id));
    expect(flags).toMatchObject({ success: true, status: "suspended" });
    if (flags.success) expect(flags.featureFlags.construction).toBe(true);
  });

  it("requireCompanyFeature / getCompanyFeatureFlags keep their shapes", async () => {
    expect(await requireCompanyFeature(String(L.id), "construction")).toMatchObject({ success: true });
    expect(await requireCompanyFeature(String(S.id), "construction")).toEqual({ success: false, message: "Feature disabled", status: 403 });
    expect(await requireCompanyFeature(String(P.id), "construction")).toMatchObject({ success: true, featureFlags: { construction: true } });
    expect(await requireCompanyFeature("not-an-id", "construction")).toEqual({ success: false, message: "Invalid company context", status: 400 });
    expect(await getCompanyFeatureFlags(String(new mongoose.Types.ObjectId()))).toEqual({ success: false, message: "Company not found" });
    // Legacy flags written directly are seen at once (the Company row is never cached).
    await Company.updateOne({ _id: L.id }, { $set: { "featureFlags.construction": false } });
    expect(await requireCompanyFeature(String(L.id), "construction")).toEqual({ success: false, message: "Feature disabled", status: 403 });
  });
});

describe("checkMe", () => {
  async function me(world: World) {
    cookieJar.token = jwt.sign({ sub: world.admin.id, name: world.admin.name, email: world.admin.email }, "test-secret");
    const { default: checkMe } = await import("@/utils/middlewares/checkMe");
    const result = await checkMe(true);
    expect(result.success).toBe(true);
    return (result as { user: { featureFlags?: Record<string, boolean>; hiddenModules?: string[]; licence?: Record<string, unknown> } }).user;
  }

  it("user.featureFlags from the entitlements, + hiddenModules and licence", async () => {
    expect((await me(L)).featureFlags?.construction).toBe(true);
    expect((await me(L)).licence).toMatchObject({ status: "active", planKey: null, readOnlyWarning: false });
    expect((await me(S)).featureFlags?.construction).toBe(false);
    await CompanySubscription.updateOne({ companyId: P.id }, { $set: { hiddenModuleKeys: ["tickets"], status: "past_due", currentPeriodEnd: new Date(Date.now() - 86_400_000) } });
    await invalidateEntitlements(P.id);
    const user = await me(P);
    expect(user.featureFlags).toMatchObject({ construction: true, tickets: true }); // hidden ≠ disabled
    expect(user.hiddenModules).toEqual(["tickets"]);
    expect(user.licence).toMatchObject({ status: "past_due", planKey: "business", readOnlyWarning: true });
  });
});

describe("M09-D12 direct readers", () => {
  it("public-token flows (amendment, completion, external participant) follow the resolved construction flag", async () => {
    for (const [world, expected] of [
      [L, true],
      [S, false],
      [P, true],
    ] as const) {
      expect(Boolean(await resolvePublicAmendment(world.tokens.amendment)), "amendment").toBe(expected);
      expect(Boolean(await resolveCompletionToken(world.tokens.completion)), "completion").toBe(expected);
      expect(Boolean(await resolveExternalToken(world.tokens.external)), "external").toBe(expected);
    }
    const resolved = await resolvePublicAmendment(P.tokens.amendment);
    expect(resolved?.company.featureFlags.construction).toBe(true);
  });

  it("crons select the entitled companies (legacy flag or plan), never an overridden one", async () => {
    const ids = (await findCompaniesWithFeature({ feature: "construction", filter: { status: "active" }, select: "_id" })).map((row) => String(row.company._id)).sort();
    expect(ids).toEqual([String(L.id), String(P.id)].sort());
    expect((await runDeliveryRiskPass({ now: new Date() })).totals.companies).toBe(2);
    expect((await runInvoiceSchedulePass({ now: new Date() })).totals.companies).toBe(2);
  });
});

describe("M09-D1 legacy admin flag writes and admin GETs", () => {
  const adminId = String(new mongoose.Types.ObjectId());

  it("GET detail / list return the configured flags; a legacy company keeps its legacy flags", async () => {
    const detailS = await getCompanyDetail({ companyId: String(S.id) });
    expect(detailS.success && detailS.data.company.featureFlags.construction).toBe(false);
    const detailP = await getCompanyDetail({ companyId: String(P.id) });
    expect(detailP.success && detailP.data.company.featureFlags).toMatchObject({ construction: true, aiTenderImport: true, voiceMessages: false });
    const detailL = await getCompanyDetail({ companyId: String(L.id) });
    expect(detailL.success && detailL.data.company.featureFlags.construction).toBe(true);
    const list = await listCompanies({ limit: 10 });
    const byId = new Map(list.data.items.map((item) => [String(item._id), item.featureFlags]));
    expect(byId.get(String(S.id))?.construction).toBe(false);
    expect(byId.get(String(P.id))?.construction).toBe(true);
  });

  it("PATCH featureFlags: an override is set when it differs from the plan, removed when equal; Company.featureFlags written as before", async () => {
    const current = (await getCompanyDetail({ companyId: String(S.id) })) as { data: { company: { featureFlags: Record<string, boolean> } } };
    const turnOn = await updateCompanyFeatureFlags({ companyId: String(S.id), featureFlags: { ...current.data.company.featureFlags, construction: true } as never, performedBy: adminId });
    expect(turnOn.success).toBe(true);
    let subscription = await CompanySubscription.findOne({ companyId: S.id }).lean<{ overrides: Array<{ moduleKey: string }>; history: Array<{ action: string }> }>();
    expect(subscription!.overrides).toEqual([]); // equal to the business plan → override removed
    expect(subscription!.history.at(-1)?.action).toBe("legacy_feature_flags");
    expect(await requireCompanyFeature(String(S.id), "construction")).toMatchObject({ success: true });

    await updateCompanyFeatureFlags({ companyId: String(S.id), featureFlags: { ...current.data.company.featureFlags, construction: false, advancedRoles: true } as never, performedBy: adminId });
    subscription = await CompanySubscription.findOne({ companyId: S.id }).lean();
    expect(subscription!.overrides.map((row: { moduleKey: string; enabled?: boolean; reason?: string }) => [row.moduleKey, row.enabled, row.reason]).sort()).toEqual([["construction", false, "legacy featureFlags toggle"]]);
    // advancedRoles is in the business plan (pro) → equal → no override; Company.featureFlags keeps the written value.
    expect((await Company.findOne({ _id: S.id }).lean<{ featureFlags: Record<string, boolean> }>())!.featureFlags).toMatchObject({ construction: false, advancedRoles: true });

    // A legacy company never gets a subscription from a flag write.
    await updateCompanyFeatureFlags({ companyId: String(L.id), featureFlags: { ...LEGACY_ON, construction: false } as never, performedBy: adminId });
    expect(await CompanySubscription.exists({ companyId: L.id })).toBeNull();
    expect(await requireCompanyFeature(String(L.id), "construction")).toMatchObject({ status: 403 });
  });

  it("quotas PATCH paid options: a dependency-blocked option keeps showing the Super Admin's setting (pre-M09 behaviour)", async () => {
    await updateCompanyQuotas({ companyId: String(S.id), input: { featureFlags: { voiceMessages: true } }, performedBy: adminId });
    const overview = await getCompanyQuotaOverview(String(S.id));
    expect(overview?.paidOptions.voiceMessages).toBe(true); // override set; effective access still needs construction
    expect((await getCompanyFeatureFlags(String(S.id))) as { featureFlags: Record<string, boolean> }).toMatchObject({ featureFlags: { voiceMessages: false } });
    await updateCompanyQuotas({ companyId: String(S.id), input: { featureFlags: { voiceMessages: false } }, performedBy: adminId });
    const subscription = await CompanySubscription.findOne({ companyId: S.id }).lean<{ overrides: Array<{ moduleKey: string }> }>();
    expect(subscription!.overrides.map((row) => row.moduleKey)).toEqual(["construction"]);
    expect((await getCompanyQuotaOverview(String(S.id)))?.paidOptions.voiceMessages).toBe(false);
  });

  it("M09-D11: the storage limit is min(Company quota, plan storage)", async () => {
    await Company.updateOne({ _id: P.id }, { $set: { "quotas.storageGb": 500 } });
    const overview = await getCompanyQuotaOverview(String(P.id));
    expect(overview?.quotas.storageGb).toBe(500);
    expect(overview?.limits.storageBytes).toBe(100 * 1024 * 1024 * 1024);
    const legacy = await getCompanyQuotaOverview(String(L.id));
    expect(legacy?.limits.storageBytes).toBe(legacy!.quotas.storageGb * 1024 * 1024 * 1024);
  });
});
