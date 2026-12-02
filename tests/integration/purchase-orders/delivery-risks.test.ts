/**
 * M06/B4 (T2): delivery-risk pass. Flags overdue / needed_before_expected (and short_delivery from close-short) on the
 * orders still expected; NEW flags notify the administrators / managers who may view purchase orders ONCE per order and
 * flag: run twice → one notification, concurrent runs (barrier) → one notification, a flag that appears later → its
 * own notification. Drafts, received / cancelled orders, companies without construction or suspended are skipped.
 * The cron route: 401 without CRON_SECRET, counts with it, asOf honoured on test servers only.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import { addDays, businessToday } from "@/lib/calendar/view";
import { deliveryRiskRecipients, runDeliveryRiskPass } from "@/lib/cron/delivery-risk-pass";
import { makeMaterial, makeMaterialRequirement, makePurchaseOrder } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { TEST_CRON_SECRET } from "@/tests/setup/test-env";

import { GET as cronRoute } from "@/app/api/cron/delivery-risks/route";

import { buildMaterialsWorld, overridePermissions, type MaterialsWorld } from "../materials/helpers";

let W: MaterialsWorld;
const NOW = new Date();
const day = (offset: number) => new Date(`${addDays(businessToday(NOW), offset)}T00:00:00.000Z`);
let previousSecret: string | undefined;

async function order(status: string, expected: Date | null, extra: { companyId?: mongoose.Types.ObjectId; supplierId?: string; requirementId?: unknown; number?: string; riskFlags?: string[] } = {}) {
  const companyId = extra.companyId ?? W.A.companyId;
  const material = await makeMaterial({ companyId, name: `M ${new mongoose.Types.ObjectId()}` });
  return makePurchaseOrder({
    companyId,
    number: extra.number ?? `BC-R-${new mongoose.Types.ObjectId().toHexString().slice(-6)}`,
    supplierId: extra.supplierId ?? W.supplierA,
    requestedBy: W.manager.id,
    status,
    projectId: W.projectA,
    expectedDeliveryDate: expected,
    lines: [{ materialId: material._id, quantity: 5, requirementId: (extra.requirementId as string | undefined) ?? null }],
    extra: extra.riskFlags ? { riskFlags: extra.riskFlags } : undefined,
  });
}

const riskNotifications = (entityId?: unknown) => Notification.find({ type: "delivery_risk", ...(entityId ? { entityId } : {}) }).lean<Array<{ userId: unknown; message: string; link: string; entityId: unknown }>>();

beforeAll(async () => {
  await startMongo();
  previousSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = TEST_CRON_SECRET;
});
afterAll(async () => {
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  W = await buildMaterialsWorld();
});

describe("delivery-risk pass", () => {
  it("flags and notifies once per order and flag; a second run notifies nobody", async () => {
    const material = await makeMaterial({ companyId: W.A.companyId, name: "Plaster" });
    const requirement = await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: material._id, requiredQty: 5, neededBy: day(-3), createdBy: W.A.admin.id });
    const late = await order("sent", day(-1), { requirementId: requirement._id, number: "BC-LATE" });
    const early = await order("approved", day(4), { requirementId: requirement._id });
    const fine = await order("partially_received", day(2));
    const draft = await order("draft", day(-5));
    const done = await order("received", day(-5));
    const cancelled = await order("cancelled", day(-5));

    const first = await runDeliveryRiskPass({ now: NOW });
    expect(first).toMatchObject({ ran: true, totals: { companies: 2, orders: 3, flagged: 2 } });
    expect(await PurchaseOrder.findOne({ _id: late._id }).lean()).toMatchObject({ riskFlags: ["overdue", "needed_before_expected"], notifiedRiskFlags: ["overdue", "needed_before_expected"] });
    expect(await PurchaseOrder.findOne({ _id: early._id }).lean()).toMatchObject({ riskFlags: ["needed_before_expected"] });
    for (const quiet of [fine, draft, done, cancelled]) expect((await PurchaseOrder.findOne({ _id: quiet._id }).lean<{ riskFlags: string[] }>())!.riskFlags).toEqual([]);

    const notified = await riskNotifications(late._id);
    expect(notified.map((row) => String(row.userId)).sort()).toEqual([W.A.admin.id, W.manager.id, W.secondManager.id].sort());
    expect(notified[0].link).toBe(`/purchase-orders/${String(late._id)}`);
    expect(notified[0].message).toContain("BC-LATE");
    expect(await riskNotifications()).toHaveLength(6);

    const second = await runDeliveryRiskPass({ now: NOW });
    expect(second.totals.notified).toBe(0);
    expect(await riskNotifications()).toHaveLength(6);

    // Two days later the early order is overdue too: only that new flag is announced.
    await runDeliveryRiskPass({ now: new Date(NOW.getTime() + 6 * 24 * 60 * 60 * 1000) });
    const earlyRows = await riskNotifications(early._id);
    expect(earlyRows).toHaveLength(6);
    expect(await PurchaseOrder.findOne({ _id: early._id }).lean()).toMatchObject({ riskFlags: ["overdue", "needed_before_expected"] });
  });

  it("concurrent runs (barrier) still notify once", async () => {
    const late = await order("sent", day(-2));
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const runs = Array.from({ length: 5 }, async () => {
      await gate;
      return runDeliveryRiskPass({ now: NOW });
    });
    open();
    await Promise.all(runs);
    expect(await riskNotifications(late._id)).toHaveLength(3);
    expect((await PurchaseOrder.findOne({ _id: late._id }).lean<{ notifiedRiskFlags: string[] }>())!.notifiedRiskFlags).toEqual(["overdue"]);
  });

  it("short_delivery set by close-short is announced once; a cleared flag is removed from riskFlags", async () => {
    const short = await order("received", day(-1), { riskFlags: ["short_delivery"] });
    const recovered = await order("sent", day(3), { riskFlags: ["overdue"] });
    await runDeliveryRiskPass({ now: NOW });
    expect(await riskNotifications(short._id)).toHaveLength(3);
    expect(await PurchaseOrder.findOne({ _id: short._id }).lean()).toMatchObject({ riskFlags: ["short_delivery"], notifiedRiskFlags: ["short_delivery"] });
    expect((await PurchaseOrder.findOne({ _id: recovered._id }).lean<{ riskFlags: string[] }>())!.riskFlags).toEqual([]);
    await runDeliveryRiskPass({ now: NOW });
    expect(await riskNotifications(short._id)).toHaveLength(3);
  });

  it("companies without construction, or suspended, are skipped; recipients follow the purchaseOrders view right", async () => {
    const beta = await order("sent", day(-2), { companyId: W.B.companyId, supplierId: W.supplierB });
    await Company.updateOne({ _id: W.B.companyId }, { $set: { "featureFlags.construction": false } });
    const alpha = await order("sent", day(-2));
    await Company.updateOne({ _id: W.A.companyId }, { $set: { status: "suspended" } });
    expect((await runDeliveryRiskPass({ now: NOW })).totals.companies).toBe(0);
    expect(await riskNotifications()).toHaveLength(0);
    await Company.updateOne({ _id: W.A.companyId }, { $set: { status: "active" } });
    await overridePermissions(W.A, "manager", "purchaseOrders", { canView: false });
    expect((await deliveryRiskRecipients(W.A.companyId, { advancedRoles: true } as never)).sort()).toEqual([W.A.admin.id]);
    await runDeliveryRiskPass({ now: NOW });
    expect((await riskNotifications(alpha._id)).map((row) => String(row.userId))).toEqual([W.A.admin.id]);
    expect(await riskNotifications(beta._id)).toHaveLength(0);
  });
});

describe("cron route /api/cron/delivery-risks", () => {
  const cron = (headers: Record<string, string> = {}, query = "") => cronRoute(new NextRequest(new URL(`http://localhost/api/cron/delivery-risks${query}`), { headers }));

  it("401 without or with a wrong secret; 200 with the counts with it (Bearer or x-cron-secret); asOf honoured in tests", async () => {
    await order("sent", day(-1));
    expect((await cron()).status).toBe(401);
    expect((await cron({ authorization: "Bearer wrong" })).status).toBe(401);
    expect(await Notification.countDocuments({})).toBe(0);
    const response = await cron({ authorization: `Bearer ${TEST_CRON_SECRET}` }, `?asOf=${encodeURIComponent(day(-10).toISOString())}`);
    expect(response.status).toBe(200);
    // 10 days earlier nothing is late yet.
    expect(await response.json()).toEqual({ success: true, ran: true, totals: { companies: 2, orders: 1, flagged: 0, notified: 0 } });
    const now = await cron({ "x-cron-secret": TEST_CRON_SECRET });
    expect((await now.json()).totals).toEqual({ companies: 2, orders: 1, flagged: 1, notified: 3 });
  });
});
