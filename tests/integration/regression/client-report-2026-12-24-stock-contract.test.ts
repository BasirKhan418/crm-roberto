/**
 * Client counter-test of 24 Dec 2026, with the client's figures (database parts):
 *  - P1-09 goods delivered on site never enter the depot; the three blocks of the site show the same quantities;
 *  - P1-10 what goes back to the depot leaves the cost of the site;
 *  - P1-06 contract = accepted quote + accepted amendments in the page, the list and the sort;
 *  - P2-24 an order far above the need carries a warning;
 *  - the recalculation script of the data written before the fix: dry run, apply, second run, rollback.
 */
import { mkdtempSync } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import Material from "@/db/models/Material";
import Project from "@/db/models/Project";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import StockMovement from "@/db/models/StockMovement";
import Supplier from "@/db/models/Supplier";
import { getMaterialCheck } from "@/db/repository/material-check";
import { projectMaterialCosts } from "@/db/repository/project-material-flow";
import { runSiteDeliveriesMigration } from "@/scripts/migrations/20261224-site-deliveries";
import { makeMaterial } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { buildConstructionWorld, call, type ConstructionWorld } from "../construction/b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as projectRoute } from "@/app/api/projects/[id]/route";
import { GET as projectsRoute } from "@/app/api/projects/route";
import { GET as slipsRoute, POST as slipRoute } from "@/app/api/projects/[id]/loading-slips/route";
import { POST as requirementRoute } from "@/app/api/projects/[id]/material-requirements/route";
import { GET as orderRoute } from "@/app/api/purchase-orders/[id]/route";
import { POST as ordersRoute } from "@/app/api/purchase-orders/route";
import { POST as closeShortRoute } from "@/app/api/purchase-orders/[id]/close-short/route";
import { POST as receiptRoute } from "@/app/api/purchase-orders/[id]/receipts/route";

let W: ConstructionWorld;
const oid = (id: string) => new mongoose.Types.ObjectId(id);
const material = async (stockOnHand: number) => String((await makeMaterial({ companyId: W.A.companyId, name: `Pare-vapeur ${stockOnHand}`, unit: "m²", stockOnHand: 0, purchasePriceExclTax: 9.2 } as never))._id);
const stockOf = async (id: string) => (await Material.findById(id).select("stockOnHand").lean<{ stockOnHand: number }>())!.stockOnHand;

/** The opening stock as a real movement, so that the ledger replay matches. */
async function opening(id: string, quantity: number) {
  await StockMovement.create({ companyId: W.A.companyId, materialId: id, type: "adjustment", quantity, performedBy: oid(W.A.admin.id) });
  await Material.updateOne({ _id: id }, { $set: { stockOnHand: quantity } });
}

async function order(materialId: string, deliveryTarget: "depot" | "project") {
  const supplier = await Supplier.create({ user: oid(W.A.admin.id), companyId: W.A.companyId, fullName: "Fournisseur", companyName: "Fournisseur", email: "f@example.lu" });
  const created = await call(ordersRoute, "/x", "POST", { supplierId: String(supplier._id), projectId: W.projectA, deliveryTarget, lines: [{ materialId, quantity: 200, unitPriceExclTax: 9.2 }] }, {});
  expect(created.status, created.text).toBe(201);
  await PurchaseOrder.updateOne({ _id: created.body.item._id }, { $set: { status: "sent", sentAt: new Date() } });
  return created.body.item as { _id: string; lines: Array<{ _id: string }>; overOrders?: unknown };
}
const receive = async (item: Awaited<ReturnType<typeof order>>, quantity: number) => {
  const response = await call(receiptRoute, "/x", "POST", { lines: [{ lineId: item.lines[0]._id, quantity }] }, { id: item._id });
  expect(response.status, response.text).toBeLessThan(300);
};
const slip = (direction: "out" | "return", materialId: string, quantity: number) => call(slipRoute, "/x", "POST", { direction, lines: [{ materialId, quantity }] }, { id: W.projectA });
const onSite = async (materialId: string) => {
  const check = (await getMaterialCheck({ companyId: W.A.companyId, projectId: oid(W.projectA) })).items.find((row) => row.materialId === materialId);
  const slips = await call(slipsRoute, "/x", "GET", undefined, { id: W.projectA });
  return { check: check?.onSite ?? 0, slips: slips.body.onSite.find((row: { materialId: string }) => row.materialId === materialId)?.quantity ?? 0 };
};
const cost = async () => (await projectMaterialCosts({ companyId: W.A.companyId, projectIds: [oid(W.projectA)] })).costs.reduce((sum, row) => sum + row.amount, 0);

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildConstructionWorld();
  session.user = { ...W.A.admin } as SessionUser;
});

describe("P1-09 place of delivery", () => {
  it("10 at the depot, 150 of 200 delivered on site: depot 10, site 150, 50 to come; 10 back → 20 / 140", async () => {
    const id = await material(10);
    await opening(id, 10);
    await call(requirementRoute, "/x", "POST", { materialId: id, requiredQty: 1 }, { id: W.projectA });
    const item = await order(id, "project");
    const detail = await call(orderRoute, "/x", "GET", undefined, { id: item._id });
    expect(detail.body.item.overOrders).toEqual([expect.objectContaining({ ordered: 200, planned: 1 })]);
    await receive(item, 150);
    expect(await stockOf(id)).toBe(10);
    expect(await onSite(id)).toEqual({ check: 150, slips: 150 });
    const row = (await getMaterialCheck({ companyId: W.A.companyId, projectId: oid(W.projectA) })).items.find((entry) => entry.materialId === id)!;
    expect([row.planned, row.ordered, row.delivered, row.gaps.notDelivered]).toEqual([1, 200, 150, 50]);

    const back = await slip("return", id, 10);
    expect(back.status, back.text).toBe(201);
    expect(await stockOf(id)).toBe(20);
    expect(await onSite(id)).toEqual({ check: 140, slips: 140 });
  });

  it("an order closed with less than ordered expects nothing more: the rest is missing again", async () => {
    const id = await material(0);
    await call(requirementRoute, "/x", "POST", { materialId: id, requiredQty: 200 }, { id: W.projectA });
    const item = await order(id, "project");
    await receive(item, 150);
    const closed = await call(closeShortRoute, "/x", "POST", { reason: "Rupture chez le fournisseur" }, { id: item._id });
    expect(closed.status, closed.text).toBe(200);
    const row = (await getMaterialCheck({ companyId: W.A.companyId, projectId: oid(W.projectA) })).items.find((entry) => entry.materialId === id)!;
    expect(row.gaps).toMatchObject({ toOrder: 50, notDelivered: 0 });
  });

  it("the same order delivered to the depot: depot 160, site 0", async () => {
    const id = await material(10);
    await opening(id, 10);
    await receive(await order(id, "depot"), 150);
    expect(await stockOf(id)).toBe(160);
    expect(await onSite(id)).toEqual({ check: 0, slips: 0 });
  });
});

describe("P1-10 return to the depot", () => {
  it("5 loaded at 9,20 €, 2 given back → 27,60 €; everything given back → 0", async () => {
    const id = await material(50);
    await opening(id, 50);
    await slip("out", id, 5);
    expect(await cost()).toBeCloseTo(46, 2);
    await slip("return", id, 2);
    expect(await cost()).toBeCloseTo(27.6, 2);
    await slip("return", id, 3);
    expect(await cost()).toBeCloseTo(0, 2);
    expect(await stockOf(id)).toBe(50);
  });
});

describe("P1-06 contract amount", () => {
  it("56,16 + 156,00 accepted = 212,16 in the page, the list and the sort; other amendments do not count", async () => {
    await Project.updateOne({ _id: W.projectA }, { $set: { "budget.amountExclTax": 56.16 } });
    await Project.updateOne({ _id: W.otherProjectA }, { $set: { "budget.amountExclTax": 100 } });
    const add = (status: string, netExclTax: number) => Amendment.create({ companyId: W.A.companyId, projectId: oid(W.projectA), title: status, status, totals: { netExclTax }, createdBy: oid(W.A.admin.id) });
    await Promise.all([add("draft", 99900), add("sent", 99900), add("refused", 99900)]);
    const amounts = async () => {
      const page = await call(projectRoute, "/x", "GET", undefined, { id: W.projectA });
      const list = await call(projectsRoute, "/api/projects?sortBy=budget&sortOrder=desc", "GET", undefined, {});
      return { page: page.body.item.budget.contractExclTax, list: list.body.items.find((item: { _id: string }) => item._id === W.projectA).budget.contractExclTax, first: list.body.items[0]._id };
    };
    expect(await amounts()).toEqual({ page: 56.16, list: 56.16, first: W.otherProjectA });
    await add("accepted", 15600);
    expect(await amounts()).toEqual({ page: 212.16, list: 212.16, first: W.projectA });
  });
});

describe("recalculation of the older data (scripts/migrations/20261224-site-deliveries.ts)", () => {
  it("dry run writes nothing, apply corrects, a second run finds nothing, rollback restores", async () => {
    const id = await material(10);
    await opening(id, 10);
    await receive(await order(id, "project"), 150);
    // As it was written before the fix: a depot receipt.
    await StockMovement.collection.updateMany({ materialId: oid(id), type: "site_receipt" }, { $set: { type: "receipt" } });
    await Material.updateOne({ _id: id }, { $set: { stockOnHand: 160 } });
    const reportDir = mkdtempSync(path.join(os.tmpdir(), "site-deliveries-"));
    const run = (options: { mode: "dry-run" | "apply" | "rollback"; rollbackReportPath?: string }) => runSiteDeliveriesMigration({ ...options, backupPath: reportDir, dbHost: "test", reportDir });

    const dry = await run({ mode: "dry-run" });
    expect(dry.report.changes.map((change) => [change.before.onHand, change.after.onHand])).toEqual([[160, 10]]);
    expect(await stockOf(id)).toBe(160);
    const applied = await run({ mode: "apply" });
    expect(await stockOf(id)).toBe(10);
    expect(await onSite(id)).toEqual({ check: 150, slips: 150 });
    expect((await run({ mode: "dry-run" })).report.changes).toEqual([]);
    await run({ mode: "rollback", rollbackReportPath: applied.reportPath });
    expect(await stockOf(id)).toBe(160);
  });

  it("goods already used from the depot for that site are left for a person to decide", async () => {
    const id = await material(10);
    await opening(id, 10);
    await receive(await order(id, "project"), 150);
    await StockMovement.collection.updateMany({ materialId: oid(id), type: "site_receipt" }, { $set: { type: "receipt" } });
    await StockMovement.create({ companyId: W.A.companyId, materialId: id, projectId: oid(W.projectA), type: "consumption", quantity: 20, performedBy: oid(W.A.admin.id) });
    const { report } = await runSiteDeliveriesMigration({ mode: "dry-run", dbHost: "test", reportDir: mkdtempSync(path.join(os.tmpdir(), "site-deliveries-")) });
    expect(report.changes).toEqual([]);
    expect(report.byHand).toHaveLength(1);
  });
});
