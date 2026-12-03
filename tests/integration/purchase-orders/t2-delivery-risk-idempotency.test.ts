/**
 * M06/T2 "delivery-risk pass idempotency", gaps of delivery-risks.test.ts (B4):
 * - runs 2 and 3 at the same instant write NOTHING: every purchase order is byte-identical to its state after run 1
 *   (updatedAt included) and no notification is added;
 * - a flag that clears (delivery date moved) and comes back later is not announced twice (once per order and flag),
 *   while riskFlags always shows the current state;
 * - the close-short route (which runs the company pass itself) racing three cron passes behind a barrier announces
 *   short_delivery exactly once per manager.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Notification from "@/db/models/Notification";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import { addDays, businessToday } from "@/lib/calendar/view";
import { runDeliveryRiskPass } from "@/lib/cron/delivery-risk-pass";
import { makeMaterial, makeMaterialRequirement, makePurchaseOrder } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser } from "../custom-fields/helpers";
import { buildMaterialsWorld, type MaterialsWorld } from "../materials/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as closeShortRoute } from "@/app/api/purchase-orders/[id]/close-short/route";

let W: MaterialsWorld;
const NOW = new Date();
const day = (offset: number, from = NOW) => new Date(`${addDays(businessToday(from), offset)}T00:00:00.000Z`);

async function order(status: string, expected: Date | null, requirementId: unknown = null) {
  const material = await makeMaterial({ companyId: W.A.companyId, name: `M ${new mongoose.Types.ObjectId()}` });
  return makePurchaseOrder({
    companyId: W.A.companyId,
    number: `BC-I-${new mongoose.Types.ObjectId().toHexString().slice(-8)}`,
    supplierId: W.supplierA,
    requestedBy: W.manager.id,
    status,
    projectId: W.projectA,
    expectedDeliveryDate: expected,
    lines: [{ materialId: material._id, quantity: 5, requirementId: requirementId as string | null }],
  });
}

const ordersSnapshot = async () => JSON.stringify(await PurchaseOrder.find({ companyId: W.A.companyId }).sort({ _id: 1 }).lean());
const riskCount = (entityId?: unknown) => Notification.countDocuments({ type: "delivery_risk", ...(entityId ? { entityId } : {}) });

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildMaterialsWorld();
});

describe("delivery-risk pass idempotency", () => {
  it("runs 2 and 3 at the same instant write nothing (documents byte-identical) and notify nobody", async () => {
    const material = await makeMaterial({ companyId: W.A.companyId, name: "Plaster" });
    const requirement = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: material._id, requiredQty: 5, neededBy: day(-2), createdBy: W.A.admin.id });
    await order("sent", day(-1), requirement._id);
    await order("approved", day(3), requirement._id);
    await order("partially_received", day(5));
    await order("received", day(-4));

    const first = await runDeliveryRiskPass({ now: NOW });
    expect(first.totals).toMatchObject({ orders: 3, flagged: 2 });
    const afterFirst = await ordersSnapshot();
    const notifications = await riskCount();
    expect(notifications).toBe(2 * 3);

    for (const run of [2, 3]) {
      const again = await runDeliveryRiskPass({ now: NOW });
      expect(again.totals, `run ${run}`).toMatchObject({ orders: 3, flagged: 2, notified: 0 });
      expect(await ordersSnapshot(), `run ${run}`).toBe(afterFirst);
      expect(await riskCount(), `run ${run}`).toBe(notifications);
    }
  });

  it("a flag that clears and comes back is not announced twice; riskFlags always shows the current state", async () => {
    const late = await order("sent", day(-1));
    await runDeliveryRiskPass({ now: NOW });
    expect(await PurchaseOrder.findOne({ _id: late._id }).lean()).toMatchObject({ riskFlags: ["overdue"], notifiedRiskFlags: ["overdue"] });
    expect(await riskCount(late._id)).toBe(3);

    // The supplier gives a new date: no flag any more, nothing announced.
    await PurchaseOrder.updateOne({ _id: late._id }, { $set: { expectedDeliveryDate: day(4) } });
    const cleared = await runDeliveryRiskPass({ now: NOW });
    expect(cleared.totals.notified).toBe(0);
    expect(await PurchaseOrder.findOne({ _id: late._id }).lean()).toMatchObject({ riskFlags: [], notifiedRiskFlags: ["overdue"] });

    // Late again a week later: flagged again, still not re-announced.
    const later = new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000);
    const back = await runDeliveryRiskPass({ now: later });
    expect(back.totals).toMatchObject({ flagged: 1, notified: 0 });
    expect(await PurchaseOrder.findOne({ _id: late._id }).lean()).toMatchObject({ riskFlags: ["overdue"], notifiedRiskFlags: ["overdue"] });
    expect(await riskCount(late._id)).toBe(3);
  });

  it("close-short racing three cron passes (barrier): short_delivery announced exactly once per manager", async () => {
    const short = await order("sent", day(6));
    session.user = W.A.admin;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const close = (async () => {
      await gate;
      const response = await closeShortRoute(request("http://localhost/x", "POST", { reason: "Supplier stopped this product" }) as never, { params: Promise.resolve({ id: String(short._id) }) });
      return response.status;
    })();
    const passes = Array.from({ length: 3 }, async () => {
      await gate;
      return runDeliveryRiskPass({ now: NOW });
    });
    open();
    const [status] = await Promise.all([close, ...passes]);
    expect(status).toBe(200);
    // Whatever ran first, a pass after the close announces the flag if none did yet.
    await runDeliveryRiskPass({ now: NOW });
    const rows = await Notification.find({ type: "delivery_risk", entityId: short._id }).lean<Array<{ userId: unknown }>>();
    expect(rows.map((row) => String(row.userId)).sort()).toEqual([W.A.admin.id, W.manager.id, W.secondManager.id].sort());
    expect(await PurchaseOrder.findOne({ _id: short._id }).lean()).toMatchObject({ status: "received", riskFlags: ["short_delivery"], notifiedRiskFlags: ["short_delivery"] });
  });
});
