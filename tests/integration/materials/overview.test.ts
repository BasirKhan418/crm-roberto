/**
 * M06/B3 (T2): GET /api/projects/[id]/materials/overview through the real route handler: shortage maths with partial
 * orders (ordered / received / reserved / consumed), statuses, free stock per material, risk flags of the open orders
 * serving each requirement (overdue, needed before expected, short delivery; cancelled orders ignored), totals in
 * euros rounded once per line (consumption cost = Σ roundMoney(quantity × cost snapshot)), totals absent for field
 * staff, project gate (other company / field staff off the project → 404).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { addDays, businessToday } from "@/lib/calendar/view";
import { recordMovement } from "@/lib/materials/stock-ledger";
import { makeMaterial, makeMaterialRequirement, makePurchaseOrder } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser } from "../custom-fields/helpers";
import { allKeys, buildMaterialsWorld, MONEY_KEYS, type MaterialsWorld } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as overviewRoute } from "@/app/api/projects/[id]/materials/overview/route";

let W: MaterialsWorld;
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildMaterialsWorld();
});

async function overview(user: SessionUser, projectId = W.projectA) {
  session.user = user;
  const response = await overviewRoute(request(`/api/projects/${projectId}/materials/overview`), idParams(projectId));
  return { status: response.status, body: await response.json() };
}

describe("materials overview", () => {
  it("shortage = required − reserved − consumed − (ordered − received), with partial orders; totals rounded per line", async () => {
    const today = businessToday(new Date());
    const companyId = W.A.companyId;
    const actor = W.A.admin.id;
    const cement = await makeMaterial({ companyId, name: "Cement", unit: "sac", purchasePriceExclTax: 8.335 });
    const plaster = await makeMaterial({ companyId, name: "Plaster", unit: "m²", purchasePriceExclTax: 4.15 });
    const sand = await makeMaterial({ companyId, name: "Sand", unit: "t", purchasePriceExclTax: 32.4 });

    // Cement: 20 required, 12 in stock → 12 reserved, 3 consumed of the reservation, 4 on a sent order (none received).
    const cementReq = await makeMaterialRequirement({ companyId, projectId: W.projectA, materialId: cement._id, requiredQty: 20, orderedQty: 4, status: "ordered", createdBy: actor });
    await recordMovement({ companyId, materialId: cement._id, type: "receipt", quantity: 15, userId: actor });
    await recordMovement({ companyId, materialId: cement._id, requirementId: cementReq._id, type: "reservation", quantity: 12, userId: actor });
    await recordMovement({ companyId, materialId: cement._id, requirementId: cementReq._id, type: "consumption", quantity: 3, userId: actor });
    // Plaster: 40 required, 40 ordered, 25 received and reserved (partial delivery), needed before the expected date.
    const plasterReq = await makeMaterialRequirement({ companyId, projectId: W.projectA, materialId: plaster._id, requiredQty: 40, orderedQty: 40, status: "ordered", neededBy: dayDate(addDays(today, 3)), createdBy: actor });
    await recordMovement({ companyId, materialId: plaster._id, requirementId: plasterReq._id, type: "receipt", quantity: 25, userId: actor });
    await recordMovement({ companyId, materialId: plaster._id, requirementId: plasterReq._id, type: "reservation", quantity: 25, userId: actor });
    // Sand: 5 required, nothing at all.
    const sandReq = await makeMaterialRequirement({ companyId, projectId: W.projectA, materialId: sand._id, requiredQty: 5, createdBy: actor });
    // Another project's requirement never shows.
    await makeMaterialRequirement({ companyId, projectId: W.otherProjectA, materialId: sand._id, requiredQty: 99, createdBy: actor });

    await makePurchaseOrder({ companyId, number: "BC-T-1", supplierId: W.supplierA, requestedBy: actor, status: "sent", projectId: W.projectA, expectedDeliveryDate: dayDate(addDays(today, -1)), lines: [{ materialId: cement._id, requirementId: cementReq._id, quantity: 4, unitPriceExclTax: 8 }] });
    await makePurchaseOrder({
      companyId,
      number: "BC-T-2",
      supplierId: W.supplierA,
      requestedBy: actor,
      status: "partially_received",
      projectId: W.projectA,
      expectedDeliveryDate: dayDate(addDays(today, 6)),
      lines: [{ materialId: plaster._id, requirementId: plasterReq._id, quantity: 40, receivedQty: 25, unitPriceExclTax: 4.15 }],
      extra: { riskFlags: ["short_delivery"] },
    });
    // A cancelled order with a past date adds no flag.
    await makePurchaseOrder({ companyId, number: "BC-T-3", supplierId: W.supplierA, requestedBy: actor, status: "cancelled", expectedDeliveryDate: dayDate(addDays(today, -9)), lines: [{ materialId: sand._id, requirementId: sandReq._id, quantity: 5 }] });

    const { status, body } = await overview(W.A.admin);
    expect(status).toBe(200);
    const item = body.item as { projectId: string; items: Array<Record<string, unknown>>; totals: Record<string, number> };
    expect(item.projectId).toBe(W.projectA);
    const rows = Object.fromEntries(item.items.map((row) => [(row.material as { name: string }).name, row]));
    expect(Object.keys(rows)).toEqual(["Cement", "Plaster", "Sand"]);
    expect(rows.Cement).toMatchObject({ requiredQty: 20, reservedQty: 9, consumedQty: 3, orderedQty: 4, receivedQty: 0, shortage: 4, status: "ordered", available: 3, riskFlags: ["overdue"] });
    // Received at the depot and reserved there: nothing is on the site yet (client report 24 Dec 2026 P1-09).
    expect(rows.Plaster).toMatchObject({ requiredQty: 40, reservedQty: 25, orderedQty: 40, receivedQty: 0, shortage: 0, status: "partially_received", available: 0, riskFlags: ["needed_before_expected", "short_delivery"] });
    expect(rows.Sand).toMatchObject({ requiredQty: 5, shortage: 5, status: "open", available: 0, riskFlags: [], neededBy: null });

    // required: 20 × 8.335 = 166.70 (166.7 after rounding), 40 × 4.15 = 166.00, 5 × 32.4 = 162.00
    // reserved: 9 × 8.335 = 75.015 → 75.02, 25 × 4.15 = 103.75 ; shortage: 4 × 8.335 = 33.34, 5 × 32.4 = 162
    // consumed: 3 × 8.335 = 25.005 → 25.01 (cost snapshot of the consumption)
    expect(item.totals).toEqual({ requiredExclTax: 494.7, reservedExclTax: 178.77, shortageExclTax: 195.34, consumedExclTax: 25.01 });
  });

  it("totals are absent for field staff and the secretary (no material cost right); present for read_only", async () => {
    const material = await makeMaterial({ companyId: W.A.companyId, name: "Rail", purchasePriceExclTax: 1.2 });
    await makeMaterialRequirement({ companyId: W.A.companyId, projectId: W.projectA, materialId: material._id, requiredQty: 3, createdBy: W.A.admin.id });
    for (const user of [W.technician, W.secretary]) {
      const { status, body } = await overview(user);
      expect(status).toBe(200);
      expect(body.item.items).toHaveLength(1);
      expect([...allKeys(body)].filter((key) => MONEY_KEYS.includes(key))).toEqual([]);
    }
    expect((await overview(W.readOnly)).body.item.totals).toEqual({ requiredExclTax: 3.6, reservedExclTax: 0, shortageExclTax: 3.6, consumedExclTax: 0 });
  });

  it("project gate: another company's project, a field-staff user off the project, a malformed id → 404", async () => {
    expect((await overview(W.B.admin)).status).toBe(404);
    expect((await overview(W.outsider)).status).toBe(404);
    expect((await overview(W.A.admin, "nope")).status).toBe(404);
    expect((await overview(W.A.admin, String(new mongoose.Types.ObjectId()))).status).toBe(404);
    expect((await overview(W.A.admin, W.projectB)).status).toBe(404);
  });

  it("an empty project answers empty items and zero totals", async () => {
    const { body } = await overview(W.A.admin, W.otherProjectA);
    expect(body).toEqual({ success: true, item: { projectId: W.otherProjectA, items: [], totals: { requiredExclTax: 0, reservedExclTax: 0, shortageExclTax: 0, consumedExclTax: 0 } } });
  });
});
