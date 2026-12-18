/**
 * Client report 17 Dec 2026 (I4): a cancelled project is read-only everywhere, not only its main fields.
 *  - Matériel: no new need, no reservation, no consumption, no order of the shortages (409); reading still works and
 *    a reservation can still be released (it gives the stock back).
 *  - A closed (completed) project: same for materials; it still takes its final invoice only.
 *  - Hours, documents and invoices: refused on a cancelled project.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Project from "@/db/models/Project";
import WorkItem from "@/db/models/WorkItem";
import { issueProjectInvoice } from "@/db/repository/project-billing";
import { createTimeEntry } from "@/db/repository/time-entry";
import { recordMovement } from "@/lib/materials/stock-ledger";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser } from "../custom-fields/helpers";
import { buildMaterialsWorld, type MaterialsWorld } from "../materials/helpers";
import { buildBillingWorld, type BillingWorld } from "../construction/b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const { POST: createMaterialRoute } = await import("@/app/api/materials/route");
const { GET: listRequirementsRoute, POST: createRequirementRoute } = await import("@/app/api/projects/[id]/material-requirements/route");
const { POST: reserveRoute } = await import("@/app/api/projects/[id]/material-requirements/[reqId]/reserve/route");
const { POST: releaseRoute } = await import("@/app/api/projects/[id]/material-requirements/[reqId]/release/route");
const { POST: consumeRoute } = await import("@/app/api/projects/[id]/material-requirements/[reqId]/consume/route");
const { POST: fromShortagesRoute } = await import("@/app/api/purchase-orders/from-shortages/route");

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const reqParams = (id: string, reqId: string) => ({ params: Promise.resolve({ id, reqId }) });

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(clearDb);

describe("I4: materials of a cancelled / closed project", () => {
  let W: MaterialsWorld;
  beforeEach(async () => {
    W = await buildMaterialsWorld();
    session.user = W.A.admin;
  });

  async function setup() {
    const material = (await (await createMaterialRoute(request("/api/materials", "POST", { name: "Tuiles", unit: "u", purchasePriceExclTax: 2 }))).json()).item as { _id: string };
    await recordMovement({ companyId: W.A.companyId, materialId: material._id, type: "receipt", quantity: 10, userId: W.A.admin.id });
    const created = await createRequirementRoute(request(`/api/projects/${W.projectA}/material-requirements`, "POST", { materialId: material._id, requiredQty: 30 }), idParams(W.projectA));
    expect(created.status).toBe(201);
    const requirement = (await created.json()).item as { _id: string };
    expect((await reserveRoute(request(`/api/projects/${W.projectA}/material-requirements/${requirement._id}/reserve`, "POST", { quantity: 5 }), reqParams(W.projectA, requirement._id))).status).toBeLessThan(300);
    return { material, requirement };
  }

  for (const status of ["cancelled", "completed"] as const) {
    it(`${status}: no need, reservation, consumption or order; reading and releasing still work`, async () => {
      const { material, requirement } = await setup();
      await Project.updateOne({ _id: W.projectA }, { $set: { status } });

      const add = await createRequirementRoute(request(`/api/projects/${W.projectA}/material-requirements`, "POST", { materialId: material._id, requiredQty: 1 }), idParams(W.projectA));
      expect(add.status).toBe(409);
      // 18 Dec 2026 (I4): one message per status, shared by every write of the project.
      expect((await add.json()).message).toBe(status === "cancelled" ? "__i18n__:projects.readOnlyCancelled" : "__i18n__:projects.readOnlyCompleted");
      expect((await reserveRoute(request("/x", "POST", { quantity: 1 }), reqParams(W.projectA, requirement._id))).status).toBe(409);
      expect((await consumeRoute(request("/x", "POST", { quantity: 1 }), reqParams(W.projectA, requirement._id))).status).toBe(409);
      expect((await fromShortagesRoute(request("/api/purchase-orders/from-shortages", "POST", { projectId: W.projectA }))).status).toBe(409);

      expect((await listRequirementsRoute(request(`/api/projects/${W.projectA}/material-requirements`), idParams(W.projectA))).status).toBe(200);
      expect((await releaseRoute(request("/x", "POST", { quantity: 5 }), reqParams(W.projectA, requirement._id))).status).toBeLessThan(300);
    });
  }
});

describe("I4: hours and invoices of a cancelled project", () => {
  let B: BillingWorld;
  beforeEach(async () => {
    B = await buildBillingWorld();
  });
  const project = () => ({ _id: B.projectId, companyId: B.companyId, number: "PRJ", name: "Résidence Test", clientId: B.client._id as mongoose.Types.ObjectId });

  it("refuses hours and every invoice on a cancelled project", async () => {
    await Project.updateOne({ _id: B.projectId }, { $set: { status: "cancelled" } });
    const hours = await createTimeEntry({ companyId: B.companyId, access: { userId: B.admin.id, role: "administrator", canManage: true }, input: { projectId: String(B.projectId), date: "2026-12-01", hours: 4 } as never });
    expect(hours).toMatchObject({ success: false, status: 409 });
    for (const kind of ["advance", "progress", "final"] as const) {
      await expect(
        issueProjectInvoice({ companyId: B.companyId, tenant: B.tenant, userId: B.admin.id, project: project(), request: kind === "advance" ? { kind, mode: "percent", value: 10 } : { kind }, locale: "fr" })
      ).rejects.toMatchObject({ status: 409 });
    }
  });

  it("a closed project only takes its final invoice", async () => {
    await WorkItem.updateOne({ _id: B.wi1, companyId: B.companyId }, { $set: { completedQuantity: 100 } });
    await Project.updateOne({ _id: B.projectId }, { $set: { status: "completed" } });
    await expect(
      issueProjectInvoice({ companyId: B.companyId, tenant: B.tenant, userId: B.admin.id, project: project(), request: { kind: "advance", mode: "percent", value: 10 }, locale: "fr" })
    ).rejects.toMatchObject({ status: 409 });
    const final = await issueProjectInvoice({ companyId: B.companyId, tenant: B.tenant, userId: B.admin.id, project: project(), request: { kind: "final" }, locale: "fr" });
    expect(final.invoiceKind).toBe("final");
  });
});
