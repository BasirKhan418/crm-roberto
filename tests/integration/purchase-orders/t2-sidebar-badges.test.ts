/**
 * M06/T2: GET /api/sidebar/badges → purchaseOrders.pendingApprovalCount (M06/F2), through the real handler (session
 * mocked). Counts only the caller's company's pending_approval orders that are not deleted; only for
 * purchaseOrders:manage (administrator / manager by default; a technician, a secretary and read_only get 0); 0 for
 * every role when the construction feature is off (Beta); a field-staff role given the right by an override counts
 * only orders without project or on its projects (M06-D6). The other badges keep their shape.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import { makeMaterial, makePurchaseOrder } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { type SessionUser } from "../custom-fields/helpers";
import { buildMaterialsWorld, overridePermissions, sessionFor, type MaterialsWorld } from "../materials/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as badgesRoute } from "@/app/api/sidebar/badges/route";

let W: MaterialsWorld;

async function badges(user: SessionUser | null) {
  session.user = user;
  const response = await badgesRoute();
  return { status: response.status, body: await response.json() };
}

async function count(user: SessionUser) {
  const result = await badges(user);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return result.body.data.purchaseOrders.pendingApprovalCount as number;
}

async function order(companyId: mongoose.Types.ObjectId, status: string, extra: { projectId?: string | null; supplierId?: string; deleted?: boolean } = {}) {
  const material = await makeMaterial({ companyId, name: `M ${new mongoose.Types.ObjectId()}` });
  return makePurchaseOrder({
    companyId,
    number: `BC-T2-${new mongoose.Types.ObjectId().toHexString().slice(-8)}`,
    supplierId: extra.supplierId ?? W.supplierA,
    requestedBy: W.manager.id,
    status,
    projectId: extra.projectId === undefined ? W.projectA : extra.projectId,
    lines: [{ materialId: material._id, quantity: 1 }],
    extra: extra.deleted ? { deletedAt: new Date() } : undefined,
  });
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildMaterialsWorld();
  // Alpha: 3 waiting for approval (one without project, one on the other project), plus noise that never counts.
  await order(W.A.companyId, "pending_approval");
  await order(W.A.companyId, "pending_approval", { projectId: null });
  await order(W.A.companyId, "pending_approval", { projectId: W.otherProjectA });
  await order(W.A.companyId, "pending_approval", { deleted: true });
  for (const status of ["draft", "approved", "sent", "partially_received", "received", "cancelled"]) await order(W.A.companyId, status);
  // Beta: 2 waiting.
  await order(W.B.companyId, "pending_approval", { projectId: W.projectB, supplierId: W.supplierB });
  await order(W.B.companyId, "pending_approval", { projectId: W.projectB, supplierId: W.supplierB });
});

describe("GET /api/sidebar/badges purchaseOrders.pendingApprovalCount", () => {
  it("401 without a session", async () => {
    expect((await badges(null)).status).toBe(401);
  });

  it("administrator and manager: the company's pending, non-deleted orders only (3)", async () => {
    expect(await count(W.A.admin)).toBe(3);
    expect(await count(W.manager)).toBe(3);
  });

  it("roles without purchaseOrders:manage get 0 (technician, standard user, secretary, read_only)", async () => {
    for (const user of [W.technician, W.standard, W.secretary, W.readOnly]) expect(await count(user), user.role).toBe(0);
  });

  it("Beta with construction OFF (as in the seed) gets 0 even for its administrator; switched on → only its own 2", async () => {
    await Company.updateOne({ _id: W.B.companyId }, { $set: { "featureFlags.construction": false } });
    expect(await count(W.B.admin)).toBe(0);
    await Company.updateOne({ _id: W.B.companyId }, { $set: { "featureFlags.construction": true } });
    expect(await count(W.B.admin)).toBe(2);
  });

  it("construction switched off for Alpha → 0 for the administrator too", async () => {
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "featureFlags.construction": false } });
    expect(await count(W.A.admin)).toBe(0);
  });

  it("a manager whose purchaseOrders:manage is removed by an override gets 0", async () => {
    await overridePermissions(W.A, "manager", "purchaseOrders", { canView: true, canCreate: true, canEdit: true });
    expect(await count(W.manager)).toBe(0);
    expect(await count(W.A.admin)).toBe(3);
  });

  it("a technician given purchaseOrders:manage counts orders without project or on its projects only (M06-D6)", async () => {
    await overridePermissions(W.A, "technician", "purchaseOrders", { canView: true, canCreate: true, canEdit: true, canManage: true });
    // W.technician is assigned to projectA (today): its order + the one without project.
    expect(await count(W.technician)).toBe(2);
    // A technician on no project: only the order without project.
    expect(await count(W.outsider)).toBe(1);
  });

  it("the rest of the payload keeps its shape", async () => {
    const result = await badges(W.manager);
    expect(Object.keys(result.body.data).sort()).toEqual(["expenses", "invoices", "purchaseOrders", "quotes", "tickets"]);
    expect(result.body.data.purchaseOrders).toEqual({ pendingApprovalCount: 3 });
  });

  it("a new submission is counted at once; an approval removes it", async () => {
    const pending = await order(W.A.companyId, "pending_approval");
    expect(await count(W.manager)).toBe(4);
    await mongoose.model("PurchaseOrder").updateOne({ _id: pending._id }, { $set: { status: "approved" } });
    expect(await count(W.manager)).toBe(3);
    const secretary = await sessionFor(W.A, "secretary");
    expect(await count(secretary)).toBe(0);
  });
});
