/**
 * M09/T3 (Wave 3, agent A): the plan storage limit on the REAL upload routes (M09-D11). The HTTP spec
 * (tests/api/m09/t3-limits-exports.spec.ts) proves the effective limit; a 402 needs more stored bytes than the 1 GB
 * plan minimum, so it is proven here with the usage counter seeded near the limit.
 *  - the M06 quota allows it (500 GB) but the plan does not (business = 100 GB) → presign and finalisation answer the
 *    existing 402 usage.quotaExceeded contract with quota = the PLAN limit; nothing is created, the counter unchanged;
 *  - extra storage on the licence → the same upload passes;
 *  - the same company without a licence (legacy) → only the M06 quota applies → 200.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import CompanyUsage from "@/db/models/CompanyUsage";
import ProjectMedia from "@/db/models/ProjectMedia";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import { getStorageDriver } from "@/lib/storage/driver";
import { usagePeriod } from "@/lib/usage/quotas";
import { seedModulesAndPlans } from "@/scripts/seed-modules-and-plans";
import { makeCompanyUsage } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser } from "../custom-fields/helpers";
import { seedMediaWorld, type MediaWorld } from "../media/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createRoute } from "@/app/api/projects/[id]/media/route";
import { POST as presignRoute } from "@/app/api/projects/[id]/media/presign/route";

const GB = 1024 * 1024 * 1024;
const PLAN_LIMIT = 100 * GB; // seeded "business" plan
const PHOTO = { fileName: "wall.jpg", mimeType: "image/jpeg", sizeBytes: 1000, kind: "photo" };

let W: MediaWorld;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

const presign = (body: Record<string, unknown> = PHOTO) => presignRoute(request(`http://localhost/api/projects/${W.project}/media/presign`, "POST", body), params(W.project));
const storageUsed = async () => ((await CompanyUsage.findOne({ companyId: W.A.companyId, period: usagePeriod() }).lean<{ storageBytes?: number } | null>())?.storageBytes ?? 0);

async function licence(set: Record<string, unknown>) {
  await CompanySubscription.updateOne({ companyId: W.A.companyId }, { $set: set }, { upsert: true });
  await invalidateEntitlements(W.A.companyId);
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-m09-storage-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  await seedModulesAndPlans();
  W = await seedMediaWorld("Storage");
  session.user = W.manager;
  // The Super Admin's M06 quota is far above the plan: only the plan can block.
  await Company.updateOne({ _id: W.A.companyId }, { $set: { "quotas.storageGb": 500 } });
  await makeCompanyUsage({ companyId: W.A.companyId, period: usagePeriod(), storageBytes: PLAN_LIMIT - 500 });
  await licence({ planKey: "business", status: "active", extraStorageGb: 0 });
});

describe("M09-D11 plan storage limit on the media upload routes", () => {
  it("presign: 402 usage.quotaExceeded with the plan limit as quota; extra storage lets it through", async () => {
    const refused = await presign();
    expect(refused.status).toBe(402);
    expect(await refused.json()).toEqual({ success: false, message: "__i18n__:usage.quotaExceeded", metric: "storageBytes", quota: PLAN_LIMIT, used: PLAN_LIMIT - 500 });
    // Within the remaining 500 bytes it is still allowed.
    expect((await presign({ ...PHOTO, sizeBytes: 500 })).status).toBe(200);

    await licence({ extraStorageGb: 1 });
    expect((await presign()).status).toBe(200);
    expect(await storageUsed()).toBe(PLAN_LIMIT - 500);
  });

  it("finalisation: an upload presigned with room left is refused once the plan no longer has it (nothing created)", async () => {
    await licence({ extraStorageGb: 1 });
    const signed = await presign();
    expect(signed.status).toBe(200);
    const item = (await signed.json()).item as { storageKey: string; mediaDraftToken: string };
    await getStorageDriver().putObject({ key: item.storageKey, body: Buffer.alloc(1000, 7), contentType: "image/jpeg" });

    await licence({ extraStorageGb: 0 });
    const body = { kind: "photo", storageKey: item.storageKey, mediaDraftToken: item.mediaDraftToken, title: "Plan limit" };
    const refused = await createRoute(request(`http://localhost/api/projects/${W.project}/media`, "POST", body), params(W.project));
    expect(refused.status).toBe(402);
    expect(await refused.json()).toMatchObject({ message: "__i18n__:usage.quotaExceeded", metric: "storageBytes", quota: PLAN_LIMIT });
    expect(await ProjectMedia.countDocuments({ companyId: W.A.companyId })).toBe(0);
    expect(await storageUsed()).toBe(PLAN_LIMIT - 500);
  });

  it("a legacy company (no licence) keeps only its M06 quota: the same upload is accepted", async () => {
    await CompanySubscription.deleteOne({ companyId: W.A.companyId });
    await invalidateEntitlements(W.A.companyId);
    const response = await presign();
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    expect(await Company.countDocuments({ _id: new mongoose.Types.ObjectId(String(W.A.companyId)) })).toBe(1);
  });
});
