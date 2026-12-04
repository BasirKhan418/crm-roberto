/**
 * M08/T2 (agent A, Wave 2): the remaining write paths that must bump the construction dashboard version directly (M08
 * §B3.3, §10 "activity events are in-process only"), beyond m08-dashboard-cache.test.ts (project update / status,
 * work item update, progress, amendment create, project invoice, credit note, payment route, invoice PATCH / DELETE,
 * requirement create / reserve, PO create, assignment create, absence create):
 *  - projects: announceCreatedProject (after the create commit), setProjectLink, softDeleteProject;
 *  - progress batch;
 *  - amendments: update, send, public accept (applies the work items), cancel, delete;
 *  - absences: review (approve) and cancel; assignments: update and delete;
 *  - material requirements: update, release, consume, delete;
 *  - purchase orders: update, submit / approve (transition), send, receipt, delete;
 *  - Stripe checkout completion (finalizeStripeInvoiceCheckoutSession, public webhook flow).
 * Every bump is on the writer's company only; another company's version never moves. Then end to end: a cached
 * dashboard answer is replaced by a fresh one after a write that has no activity event (Stripe completion).
 * Company of its own (never the seed). In-process versions (tests run without Redis).
 */
import mongoose from "mongoose";
import type Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import Invoice from "@/db/models/Invoice";
import Material from "@/db/models/Material";
import { cancelAbsence, createAbsence, reviewAbsence } from "@/db/repository/absence";
import { acceptPublicAmendment } from "@/db/repository/amendment-public";
import { cancelAmendment, createAmendment, deleteAmendment, sendAmendment, updateAmendment } from "@/db/repository/amendment";
import { createAssignment, deleteAssignment, updateAssignment } from "@/db/repository/assignment";
import { consumeRequirement, createRequirement, deleteRequirement, releaseRequirement, reserveRequirement, updateRequirement } from "@/db/repository/material-requirement";
import { recordProgressBatch } from "@/db/repository/progress";
import { announceCreatedProject, setProjectLink, softDeleteProject } from "@/db/repository/project";
import { issueProjectInvoice } from "@/db/repository/project-billing";
import { createPurchaseOrder, deletePurchaseOrder, recordReceipt, sendPurchaseOrderToSupplier, transitionPurchaseOrder, updatePurchaseOrder } from "@/db/repository/purchase-order";
import { memoryDashboardVersion } from "@/lib/construction/dashboard-cache";
import { unregisterConstructionDashboardListener } from "@/lib/construction/dashboard-listener";
import { emitActivityChanged } from "@/lib/activity-events";
import { finalizeStripeInvoiceCheckoutSession } from "@/lib/payments/finalizeStripeInvoiceCheckoutSession";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { closeRedisConnection } from "@/utils/otp/connectRedis";
import { makeCompany, makeInvoice, makeMaterial, makeProject, makeStockMovement, makeSupplier, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { signatureDataUrl } from "./b34-helpers";
import { buildBillingWorld, request, type BillingWorld, type SessionUser } from "./b5-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as dashboardRoute } from "@/app/api/construction/dashboard/route";

let W: BillingWorld;
let otherCompanyId: string;

/** Runs a write; returns how much the writer's in-process version moved (and checks the other company's did not). */
async function bump(work: () => Promise<unknown>): Promise<number> {
  const before = memoryDashboardVersion(String(W.companyId));
  const otherBefore = memoryDashboardVersion(otherCompanyId);
  const result = (await work()) as { success?: boolean } | undefined;
  if (result && typeof result === "object" && "success" in result) expect(result.success, JSON.stringify(result)).toBe(true);
  expect(memoryDashboardVersion(otherCompanyId), "another company's version moved").toBe(otherBefore);
  return memoryDashboardVersion(String(W.companyId)) - before;
}

const dataOf = <T>(result: unknown): T => (result as { data: T }).data;

beforeAll(async () => {
  await startMongo();
  await clearDb();
  W = await buildBillingWorld({ name: "Dashboard Paths SARL", locale: "en" });
  otherCompanyId = String((await makeCompany({ featureFlags: { construction: true } }))._id);
  // The route module registers the activity listener at import: remove it so every bump measured here comes from the
  // DIRECT call in the write path (the listener is only the second line of defence, M08 §10).
  unregisterConstructionDashboardListener();
}, 120_000);

afterAll(async () => {
  await closeRedisConnection();
  await stopMongo();
});

describe("listener off", () => {
  it("an activity event alone does not bump here (so every bump below is the direct call)", async () => {
    expect(
      await bump(async () => {
        emitActivityChanged({ userId: W.admin.id, type: "updated" });
        await new Promise((resolve) => setTimeout(resolve, 50));
      })
    ).toBe(0);
  });
});

describe("projects", () => {
  it("announceCreatedProject (after the create commit), setProjectLink, softDeleteProject", async () => {
    const access = { userId: W.admin.id, role: "administrator", canManage: true };
    const draft = await makeProject({ companyId: W.companyId, createdBy: W.admin.id, clientId: W.client._id, number: "PRJ-2026-990", name: "Draft site", status: "draft" });
    expect(
      await bump(() =>
        announceCreatedProject({ companyId: W.companyId, project: { _id: draft._id, number: "PRJ-2026-990", name: "Draft site", clientId: W.client._id, supervisorId: null, teamUserIds: [] } as never, userId: W.admin.id })
      )
    ).toBeGreaterThan(0);

    const invoice = await makeInvoice({ userId: W.admin.id, companyId: W.companyId, client: W.client, invoiceNumber: "FAC-2026-990", sequence: 990 } as never);
    expect(await bump(() => setProjectLink({ companyId: W.companyId, scope: W.tenant as never, access, id: String(W.projectId), type: "invoice", recordId: String(invoice._id), link: true }))).toBeGreaterThan(0);
    expect(await bump(() => setProjectLink({ companyId: W.companyId, scope: W.tenant as never, access, id: String(W.projectId), type: "invoice", recordId: String(invoice._id), link: false }))).toBeGreaterThan(0);

    expect(await bump(() => softDeleteProject({ companyId: W.companyId, access, id: String(draft._id) }))).toBeGreaterThan(0);
  });
});

describe("progress", () => {
  it("batch entry", async () => {
    expect(
      await bump(() =>
        recordProgressBatch({
          companyId: W.companyId,
          project: { _id: W.projectId, companyId: W.companyId, name: "Résidence Test", number: "PRJ" } as never,
          actor: { userId: W.manager.id, name: "Manager", canManage: true },
          input: { entries: [{ workItemId: String(W.wi1), mode: "quantity", value: 10 }], recordedAt: "2026-12-02" } as never,
          now: new Date("2026-12-04T10:00:00.000Z"),
        })
      )
    ).toBeGreaterThan(0);
  });
});

describe("amendments", () => {
  const actor = () => ({ userId: W.manager.id, name: "Manager", canManage: true, canViewFinancials: true });
  const project = () => ({ _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id });
  const create = async (title: string) => {
    const created = await createAmendment({ companyId: W.companyId, project: project() as never, actor: actor(), input: { title, lines: [{ action: "add", description: title, quantityDelta: 1, unitPriceExclTax: 10000, vatRate: 17 }] } as never });
    expect(created.success, JSON.stringify(created)).toBe(true);
    return dataOf<{ _id: string }>(created)._id;
  };

  it("update, send, public accept, cancel, delete", async () => {
    const id = await create("Extra drainage");
    expect(await bump(() => updateAmendment({ companyId: W.companyId, projectId: W.projectId, amendmentId: id, actor: actor(), input: { title: "Extra drainage (2)" } }))).toBeGreaterThan(0);

    clearOutbox();
    expect(
      await bump(() => sendAmendment({ companyId: W.companyId, tenant: W.tenant as never, project: project() as never, amendmentId: id, actor: actor(), input: { recipients: ["client@billing.test"] } as never }))
    ).toBeGreaterThan(0);
    const token = /\/amendment\/([A-Za-z0-9_-]{43})/.exec(getOutbox().at(-1)?.text ?? "")?.[1];
    expect(token, "amendment link in the outbox").toBeTruthy();
    const signature = await signatureDataUrl();
    expect(await bump(() => acceptPublicAmendment({ token: token!, input: { signerName: "Marie Client", signatureDataUrl: signature } }))).toBeGreaterThan(0);

    const toCancel = await create("Option A");
    clearOutbox();
    await sendAmendment({ companyId: W.companyId, tenant: W.tenant as never, project: project() as never, amendmentId: toCancel, actor: actor(), input: { recipients: ["client@billing.test"] } as never });
    expect(await bump(() => cancelAmendment({ companyId: W.companyId, projectId: W.projectId, amendmentId: toCancel, actor: actor() }))).toBeGreaterThan(0);

    const toDelete = await create("Option B");
    expect(await bump(() => deleteAmendment({ companyId: W.companyId, projectId: W.projectId, amendmentId: toDelete, actor: actor() }))).toBeGreaterThan(0);
  });
});

describe("team", () => {
  it("absence review (approve) and cancel; assignment update and delete", async () => {
    const worker = await makeUser({ companyId: W.companyId, role: "technician" });
    const workerId = String(worker._id);
    const created = await createAbsence({ companyId: W.companyId, actor: { userId: workerId, canManage: false, canSeeTeam: false }, input: { type: "holiday", startDate: "2026-12-20", endDate: "2026-12-21" } as never });
    expect(created.success, JSON.stringify(created)).toBe(true);
    const absenceId = String(dataOf<{ item: { _id: string } }>(created).item._id);
    const manager = { userId: W.manager.id, canManage: true, canSeeTeam: true };
    expect(await bump(() => reviewAbsence({ companyId: W.companyId, actor: manager, id: absenceId, decision: "approved" }))).toBeGreaterThan(0);
    expect(await bump(() => cancelAbsence({ companyId: W.companyId, actor: manager, id: absenceId, note: "plans changed" }))).toBeGreaterThan(0);

    const assigned = await createAssignment({ companyId: W.companyId, projectId: String(W.projectId), actorId: W.manager.id, input: { userId: workerId, startDate: "2026-12-01", endDate: "2026-12-31" } as never });
    expect(assigned.success, JSON.stringify(assigned)).toBe(true);
    const assignmentId = String(dataOf<{ assignment: { _id: string } }>(assigned).assignment._id);
    expect(await bump(() => updateAssignment({ companyId: W.companyId, projectId: String(W.projectId), assignmentId, actorId: W.manager.id, input: { endDate: "2026-12-20" } }))).toBeGreaterThan(0);
    expect(await bump(() => deleteAssignment({ companyId: W.companyId, projectId: String(W.projectId), assignmentId, actorId: W.manager.id }))).toBeGreaterThan(0);
  });
});

describe("materials and purchase orders", () => {
  it("requirement update / release / consume / delete; PO update / submit / approve / send / receipt / delete", async () => {
    const material = await makeMaterial({ companyId: W.companyId, name: "Membrane", unit: "m²", purchasePriceExclTax: 1250, createdBy: W.admin.id });
    await makeStockMovement({ companyId: W.companyId, materialId: material._id, type: "receipt", quantity: 100, performedBy: W.admin.id, unitCostExclTax: 12.5 });
    await Material.updateOne({ _id: material._id, companyId: W.companyId }, { $set: { stockOnHand: 100 } });
    const base = { companyId: W.companyId, projectId: W.projectId, actorId: W.manager.id };
    const created = await createRequirement({ ...base, input: { materialId: String(material._id), requiredQty: 40, neededBy: "2027-01-08" } as never });
    expect(created.success, JSON.stringify(created)).toBe(true);
    const id = dataOf<{ _id: string }>(created)._id;

    expect(await bump(() => updateRequirement({ ...base, id, input: { requiredQty: 45 } }))).toBeGreaterThan(0);
    await reserveRequirement({ ...base, id, input: { quantity: 10 } });
    expect(await bump(() => releaseRequirement({ ...base, id, input: { quantity: 2 } }))).toBeGreaterThan(0);
    expect(await bump(() => consumeRequirement({ ...base, id, input: { quantity: 3 } }))).toBeGreaterThan(0);

    const supplier = await makeSupplier({ userId: W.admin.id, companyId: W.companyId, fullName: "Supplier" });
    const poActor = { userId: W.manager.id, role: "manager", canManage: true, projectIds: null };
    const order = await createPurchaseOrder({
      companyId: W.companyId,
      scope: W.tenant as never,
      actor: poActor as never,
      input: { supplierId: String(supplier._id), projectId: String(W.projectId), lines: [{ materialId: String(material._id), requirementId: id, quantity: 30, unitPriceExclTax: 12.5 }], expectedDeliveryDate: "2027-01-12" } as never,
    });
    expect(order.success, JSON.stringify(order)).toBe(true);
    const orderId = String(dataOf<{ _id: string }>(order)._id);
    expect(await bump(() => updatePurchaseOrder({ companyId: W.companyId, scope: W.tenant as never, actor: poActor as never, id: orderId, input: { expectedDeliveryDate: "2027-01-15" } as never }))).toBeGreaterThan(0);
    expect(await bump(() => transitionPurchaseOrder({ companyId: W.companyId, scope: W.tenant as never, actor: poActor as never, id: orderId, action: "submit" }))).toBeGreaterThan(0);
    // Approval by another manager (no self-approval).
    const approver = await makeUser({ companyId: W.companyId, role: "administrator" });
    const approverActor = { userId: String(approver._id), role: "administrator", canManage: true, projectIds: null };
    expect(await bump(() => transitionPurchaseOrder({ companyId: W.companyId, scope: W.tenant as never, actor: approverActor as never, id: orderId, action: "approve" }))).toBeGreaterThan(0);
    const lines = dataOf<{ lines: Array<{ _id: string }> }>(order).lines;
    expect(await bump(() => sendPurchaseOrderToSupplier({ companyId: W.companyId, scope: W.tenant as never, actor: poActor as never, id: orderId, input: { recipients: ["orders@supplier.test"] } as never }))).toBeGreaterThan(0);
    expect(await bump(() => recordReceipt({ companyId: W.companyId, scope: W.tenant as never, actor: poActor as never, id: orderId, input: { lines: [{ lineId: String(lines[0]._id), quantity: 5 }] } }))).toBeGreaterThan(0);

    const draftOrder = await createPurchaseOrder({
      companyId: W.companyId,
      scope: W.tenant as never,
      actor: poActor as never,
      input: { supplierId: String(supplier._id), projectId: String(W.projectId), lines: [{ materialId: String(material._id), quantity: 1, unitPriceExclTax: 12.5 }] } as never,
    });
    expect(await bump(() => deletePurchaseOrder({ companyId: W.companyId, actor: poActor as never, id: String(dataOf<{ _id: string }>(draftOrder)._id) }))).toBeGreaterThan(0);

    const spare = await createRequirement({ ...base, input: { materialId: String(material._id), requiredQty: 1 } as never });
    expect(await bump(() => deleteRequirement({ ...base, id: dataOf<{ _id: string }>(spare)._id }))).toBeGreaterThan(0);
  });
});

describe("Stripe checkout completion (no activity event, public webhook flow)", () => {
  it("bumps the version, and a cached dashboard answer is replaced by a fresh one with the payment", async () => {
    const project = { _id: W.projectId, companyId: W.companyId, number: "PRJ", name: "Résidence Test", clientId: W.client._id };
    const issued = await issueProjectInvoice({ companyId: W.companyId, tenant: W.tenant as never, userId: W.admin.id, project: project as never, request: { kind: "advance", mode: "percent", value: 10 } as never, locale: "en" });
    const invoiceId = String((issued as { _id: unknown })._id);
    await Invoice.updateOne({ _id: invoiceId, companyId: W.companyId }, { $set: { date: new Date("2026-12-01T00:00:00.000Z") } });

    session.user = W.admin;
    const url = `/api/construction/dashboard?period=year&year=2026&status=all`;
    const call = async () => (await (await dashboardRoute(request(url) as never)).json()) as { cached: boolean; kpis: { money: { paymentsReceivedTTC: number; paymentsReceivedToDateTTC: number } } };
    await call();
    const cached = await call();
    expect(cached.cached).toBe(true);

    expect(
      await bump(() =>
        finalizeStripeInvoiceCheckoutSession(
          { payment_status: "paid", payment_intent: `pi_m08_${new mongoose.Types.ObjectId().toHexString()}`, amount_total: 50_000, currency: "eur", metadata: { invoiceId, paymentType: "remaining_balance" } } as unknown as Stripe.Checkout.Session,
          { sendReceipt: false }
        )
      )
    ).toBeGreaterThan(0);
    const fresh = await call();
    expect(fresh.cached).toBe(false);
    expect(fresh.kpis.money.paymentsReceivedToDateTTC - cached.kpis.money.paymentsReceivedToDateTTC).toBe(50_000);
  });
});
