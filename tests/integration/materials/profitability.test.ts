/**
 * M06/B4 (M06-D11): profitability materials = Σ per consumption of roundMoney(quantity × unitCostExclTax), the
 * material price stored on the movement when consumed (a later price change never rewrites it); receipts, reservations
 * and purchase orders are not counted (purchases stay 0: receipts feed the stock). Per project, per month (Europe/
 * Luxembourg) and within a date range; the consumption aggregation is index-served.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Material from "@/db/models/Material";
import StockMovement from "@/db/models/StockMovement";
import { getProfitabilityReport, getProjectProfitability } from "@/db/repository/profitability";
import { recordMovement } from "@/lib/materials/stock-ledger";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { makeMaterial, makeMaterialRequirement, makePurchaseOrder, makeStockMovement } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { buildMaterialsWorld, type MaterialsWorld } from "./helpers";

let W: MaterialsWorld;
const access = () => ({ userId: W.A.admin.id, role: "administrator", canManage: true });

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildMaterialsWorld();
});

describe("profitability materials feed", () => {
  it("sums each consumption rounded once at its cost snapshot; receipts / reservations / POs do not count", async () => {
    const companyId = W.A.companyId;
    const actor = W.A.admin.id;
    const tiles = await makeMaterial({ companyId, name: "Tiles", purchasePriceExclTax: 0.335 });
    const glue = await makeMaterial({ companyId, name: "Glue", purchasePriceExclTax: 12.5 });
    const requirement = await makeMaterialRequirement({ companyId, projectId: W.projectA, materialId: tiles._id, requiredQty: 100, createdBy: actor });
    await recordMovement({ companyId, materialId: tiles._id, type: "receipt", quantity: 100, unitCostExclTax: 0.3, userId: actor });
    await recordMovement({ companyId, materialId: glue._id, type: "receipt", quantity: 10, unitCostExclTax: 12, userId: actor });
    await recordMovement({ companyId, materialId: tiles._id, requirementId: requirement._id, type: "reservation", quantity: 9, userId: actor });
    // 3 consumptions of 3 tiles at 0.335: 1.005 → 1.01 each = 3.03 (not 9 × 0.335 = 3.015 → 3.02).
    for (let i = 0; i < 3; i += 1) await recordMovement({ companyId, materialId: tiles._id, requirementId: requirement._id, type: "consumption", quantity: 3, userId: actor });
    await Material.updateOne({ _id: glue._id }, { $set: { purchasePriceExclTax: 13 } });
    await recordMovement({ companyId, materialId: glue._id, projectId: W.projectA, type: "consumption", quantity: 2.5, userId: actor });
    // Another project's consumption stays there.
    await recordMovement({ companyId, materialId: glue._id, projectId: W.otherProjectA, type: "consumption", quantity: 1, userId: actor });
    await Material.updateOne({ _id: glue._id }, { $set: { purchasePriceExclTax: 99 } });
    await makePurchaseOrder({ companyId, number: "BC-P-1", supplierId: W.supplierA, requestedBy: actor, status: "received", projectId: W.projectA, lines: [{ materialId: tiles._id, quantity: 100, receivedQty: 100, unitPriceExclTax: 0.3 }] });

    const project = await getProjectProfitability({ companyId, access: access(), id: W.projectA });
    // 3.03 + 2.5 × 13 = 32.5 → 35.53
    expect(project).toMatchObject({ materials: 35.53, purchases: 0, totalCost: 35.53, margin: -35.53 });
    const other = await getProjectProfitability({ companyId, access: access(), id: W.otherProjectA });
    expect(other).toMatchObject({ materials: 13, purchases: 0 });
    const report = await getProfitabilityReport({ companyId, access: access(), groupBy: "project" });
    expect(report.totals).toMatchObject({ materials: 48.53, purchases: 0, projectCount: 2 });
    expect(report.items.map((row) => [row.key, row.materials])).toEqual([
      [W.projectA, 35.53],
      [W.otherProjectA, 13],
    ]);
    const beta = await getProfitabilityReport({ companyId: W.B.companyId, access: { userId: W.B.admin.id, role: "administrator", canManage: true }, groupBy: "project" });
    expect(beta.totals.materials).toBe(0);
  });

  it("splits per Luxembourg month and honours the date range", async () => {
    const companyId = W.A.companyId;
    const material = await makeMaterial({ companyId, name: "Sand" });
    const at = (iso: string, quantity: number, cost: number) =>
      makeStockMovement({ companyId, materialId: material._id, projectId: W.projectA, type: "consumption", quantity, unitCostExclTax: cost, performedBy: W.A.admin.id, occurredAt: new Date(iso) });
    // 31 Jan 23:30 UTC = 1 Feb 00:30 in Luxembourg.
    await at("2026-01-15T10:00:00.000Z", 2, 10);
    await at("2026-01-31T23:30:00.000Z", 3, 1.75);
    await at("2026-03-02T09:00:00.000Z", 4, 2.5);
    const months = await getProfitabilityReport({ companyId, access: access(), groupBy: "month" });
    expect(months.items.map((row) => [row.key, row.materials])).toEqual([
      ["2026-01", 20],
      ["2026-02", 5.25],
      ["2026-03", 10],
    ]);
    const february = await getProjectProfitability({ companyId, access: access(), id: W.projectA, range: { from: "2026-02-01", to: "2026-02-28" } });
    expect(february?.materials).toBe(5.25);
    const plan = await expectIndexUsed(StockMovement, { companyId, projectId: { $in: [new mongoose.Types.ObjectId(W.projectA)] }, type: "consumption" });
    expect(plan.indexes.length).toBeGreaterThan(0);
  });
});
