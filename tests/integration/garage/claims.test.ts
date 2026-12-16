/**
 * Garage sector, phase 3 slice 1 (automotive requirements §9): insurance claims through the REAL route handlers.
 * - create: numbered SIN-YYYY-NNN, insurer and policy prefilled from the vehicle, history "created", audit;
 *   foreign contacts / vehicles / orders refused; the order must be the same customer and vehicle;
 * - update merges details (customer and vehicle fixed), list filters and search, pending filter;
 * - status moves are recorded; decision statuses only through the decision (amounts, computed shares, money hidden
 *   without projectFinancials:view); notes; concurrent status moves → one wins;
 * - field staff only see claims of their orders; another company and other trades get 404; delete is soft.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Vehicle from "@/db/models/Vehicle";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as decisionRoute } from "@/app/api/claims/[id]/decision/route";
import { POST as notesRoute } from "@/app/api/claims/[id]/notes/route";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/claims/[id]/route";
import { POST as statusRoute } from "@/app/api/claims/[id]/status/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/claims/route";
import { POST as createProjectRoute } from "@/app/api/projects/route";

let A: Tenant;
let martin: string;
let axa: string;
let expert: string;
let clio: string;

const create = (body: Record<string, unknown>) => createRoute(request("/api/claims", "POST", body));
const get = (id: string) => getRoute(request(`/api/claims/${id}`), params(id));
const list = (query = "") => listRoute(request(`/api/claims${query ? `?${query}` : ""}`));
const move = (id: string, body: unknown) => statusRoute(request(`/api/claims/${id}/status`, "POST", body), params(id));
const decide = (id: string, body: unknown) => decisionRoute(request(`/api/claims/${id}/decision`, "POST", body), params(id));

async function newClaim(extra: Record<string, unknown> = {}) {
  const response = await create({ type: "accident", clientId: martin, vehicleId: clio, accidentDate: "2026-12-10", circumstances: "Choc arrière au feu rouge", ...extra });
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item as Record<string, unknown> & { _id: string; number: string };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Alpha");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  axa = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "AXA Luxembourg", email: "claims@axa.test" }))._id);
  expert = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Cabinet Expertise", email: "expert@exp.test" }))._id);
  clio = String(
    (
      await Vehicle.create({
        companyId: A.companyId,
        clientId: martin,
        plate: "AB-123-CD",
        plateKey: "AB123CD",
        make: "Renault",
        model: "Clio",
        insurerId: new mongoose.Types.ObjectId(axa),
        insurancePolicyNumber: "POL-778",
        createdBy: new mongoose.Types.ObjectId(A.admin.id),
      })
    )._id
  );
});

describe("insurance claims", () => {
  it("creates a numbered claim prefilled from the vehicle and refuses foreign references", async () => {
    const claim = await newClaim({ expertId: expert });
    expect(claim.number).toMatch(/^SIN-\d{4}-001$/);
    expect(claim).toMatchObject({ status: "new", type: "accident", insurer: { _id: axa, name: "AXA Luxembourg" }, policyNumber: "POL-778", expert: { _id: expert }, vehicle: { plate: "AB-123-CD", label: "Renault Clio" } });
    expect((claim.history as Array<{ kind: string }>)[0].kind).toBe("created");
    expect((await newClaim()).number).toMatch(/-002$/);
    expect(await AuditLog.countDocuments({ entityType: "insuranceClaim", action: "created" })).toBe(2);

    const other = await seedGarageTenant("Garage Beta");
    const foreignClient = String((await makeClient({ userId: other.admin.id, companyId: other.companyId, fullName: "Autre" }))._id);
    expect((await create({ type: "glass", clientId: foreignClient, vehicleId: clio })).status).toBe(400);
    expect((await create({ type: "glass", clientId: martin, vehicleId: clio, insurerId: foreignClient })).status).toBe(400);
    expect((await create({ type: "glass", clientId: martin, vehicleId: clio, accidentDate: "2030-01-01" })).status).toBe(400);

    // The repair order must be the same customer and vehicle.
    const someoneElse = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Paul Durand" }))._id);
    const otherOrder = await createProjectRoute(request("/api/projects", "POST", { name: "Autre", clientId: someoneElse }));
    const otherOrderId = (await otherOrder.json()).item._id;
    const mismatch = await create({ type: "glass", clientId: martin, vehicleId: clio, projectId: otherOrderId });
    expect(mismatch.status).toBe(400);
    expect((await mismatch.json()).errors[0].field).toBe("projectId");
  });

  it("updates details, lists with filters and search", async () => {
    const claim = await newClaim();
    const patched = await patchRoute(request(`/api/claims/${claim._id}`, "PATCH", { claimReference: "AXA-2026-555", accidentPlace: "Esch", clientId: axa }), params(claim._id));
    expect(patched.status).toBe(200);
    const item = (await patched.json()).item;
    expect(item).toMatchObject({ claimReference: "AXA-2026-555", accidentPlace: "Esch", client: { _id: martin } });
    expect(item.history[0]).toMatchObject({ kind: "updated", data: { fields: ["claimReference", "accidentPlace"] } });

    await newClaim({ type: "hail" });
    expect((await (await list()).json()).items).toHaveLength(2);
    expect((await (await list("q=AXA-2026")).json()).items.map((row: { _id: string }) => row._id)).toEqual([claim._id]);
    expect((await (await list("q=ab123")).json()).items).toHaveLength(2);
    expect((await (await list(`vehicleId=${clio}&status=new`)).json()).items).toHaveLength(2);
    expect((await (await list("status=closed")).json()).items).toHaveLength(0);
  });

  it("records status moves, decisions with computed shares and notes", async () => {
    const claim = await newClaim();
    expect((await move(claim._id, { status: "approved" })).status).toBe(400); // decision statuses need the decision
    expect((await move(claim._id, { status: "expert_appointed", note: "Cabinet X" })).status).toBe(200);
    expect((await move(claim._id, { status: "waiting_approval" })).status).toBe(200);

    expect((await decide(claim._id, { kind: "partially_approved" })).status).toBe(400); // amount required
    expect((await decide(claim._id, { kind: "refused" })).status).toBe(400); // reason required
    expect((await decide(claim._id, { kind: "approved", repairAmount: 100000, approvedAmount: 120000 })).status).toBe(400); // above the repair

    const decided = await decide(claim._id, { kind: "partially_approved", repairAmount: 150000, approvedAmount: 120000, deductibleAmount: 25000 });
    expect(decided.status, JSON.stringify(await decided.clone().json())).toBe(200);
    const item = (await decided.json()).item;
    expect(item.status).toBe("partially_approved");
    expect(item.decision).toMatchObject({ kind: "partially_approved", approvedAmount: 120000, deductibleAmount: 25000, insurerAmount: 95000, customerAmount: 55000 });
    expect(item.repairAmount).toBe(150000);

    // The repair amount changes → the customer share follows.
    const patched = await (await patchRoute(request(`/api/claims/${claim._id}`, "PATCH", { repairAmount: 160000 }), params(claim._id))).json();
    expect(patched.item.decision).toMatchObject({ insurerAmount: 95000, customerAmount: 65000 });

    const noted = await notesRoute(request(`/api/claims/${claim._id}/notes`, "POST", { note: "Appel de l'assureur" }), params(claim._id));
    expect(noted.status).toBe(201);
    const history = (await noted.json()).item.history as Array<{ kind: string; from: string | null; to: string | null }>;
    expect(history.map((entry) => entry.kind)).toEqual(["note", "updated", "decision", "status", "status", "created"]);
    expect(history[2]).toMatchObject({ from: "waiting_approval", to: "partially_approved" });
  });

  it("hides money without financial access and limits field staff to their orders", async () => {
    const order = await createProjectRoute(request("/api/projects", "POST", { name: "Carrosserie", clientId: martin, vehicleId: clio, teamUserIds: [A.technician.id] }));
    const orderId = (await order.json()).item._id;
    const onOrder = await newClaim({ projectId: orderId });
    await newClaim(); // office claim, no order
    await decide(onOrder._id, { kind: "approved", repairAmount: 100000, approvedAmount: 100000, deductibleAmount: 0 });

    session.user = A.technician;
    const items = (await (await list()).json()).items as Array<{ _id: string }>;
    expect(items.map((row) => row._id)).toEqual([onOrder._id]);
    const seen = (await (await get(onOrder._id)).json()).item;
    expect(seen.decisionKind).toBe("approved");
    expect(seen.decision).toBeUndefined();
    expect(seen.repairAmount).toBeUndefined();
    expect(JSON.stringify(seen.history)).not.toContain("100000");
    expect((await decide(onOrder._id, { kind: "refused", reason: "x" })).status).toBe(403);
  });

  it("lets one of two concurrent moves win, deletes softly, and is not found elsewhere", async () => {
    const claim = await newClaim();
    const statuses = (await Promise.all([move(claim._id, { status: "documents_pending" }), move(claim._id, { status: "expert_appointed" })])).map((r) => r.status).sort();
    expect(statuses[0]).toBe(200);
    expect([200, 409]).toContain(statuses[1]);
    const stored = await InsuranceClaim.findOne({ _id: claim._id }).lean<{ history: unknown[] }>();
    expect(stored!.history.length).toBe(statuses[1] === 200 ? 3 : 2);

    const other = await seedGarageTenant("Garage Beta");
    session.user = other.admin;
    expect((await get(claim._id)).status).toBe(404);
    expect((await move(claim._id, { status: "closed" })).status).toBe(404);

    session.user = A.admin;
    await Company.updateOne({ _id: A.companyId }, { $set: { industryKey: "electrician" } });
    expect((await get(claim._id)).status).toBe(404);
    await Company.updateOne({ _id: A.companyId }, { $set: { industryKey: "garage" } });

    expect((await deleteRoute(request(`/api/claims/${claim._id}`, "DELETE"), params(claim._id))).status).toBe(200);
    expect((await get(claim._id)).status).toBe(404);
    expect(await InsuranceClaim.countDocuments({ _id: claim._id })).toBe(1);
  });
});
