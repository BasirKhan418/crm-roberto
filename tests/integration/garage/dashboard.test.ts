/**
 * Garage sector, phase 2 slice 7 (automotive requirements §17): GET /api/dashboard/garage through the REAL handler.
 * - counts by step, expected today, late, additional work awaiting the customer, today's garage appointments, sent
 *   quotes, unpaid / overdue invoices (credit notes excluded) and maintenance reminders (overdue / within 30 days);
 * - another company's records never count; field staff count only their own orders and get no invoices;
 * - another trade gets 404.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import CalendarEvent from "@/db/models/CalendarEvent";
import Company from "@/db/models/Company";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as dashboardRoute } from "@/app/api/dashboard/garage/route";
import { POST as createProjectRoute } from "@/app/api/projects/route";

let A: Tenant;
let martin: string;
let clio: string;
const DAY = 24 * 60 * 60 * 1000;
const oid = (value: string) => new mongoose.Types.ObjectId(value);

async function order(body: Record<string, unknown>, step?: string) {
  session.user = A.admin;
  const response = await createProjectRoute(request("/api/projects", "POST", { name: "Révision", clientId: martin, ...body }));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  const id = (await response.json()).item._id as string;
  if (step) await Project.updateOne({ _id: id, companyId: A.companyId }, { $set: { workflowStep: step } });
  return id;
}

async function invoice(fields: Record<string, unknown>) {
  await Invoice.collection.insertOne({
    companyId: A.companyId,
    userId: oid(A.admin.id),
    invoiceNumber: `F-${new mongoose.Types.ObjectId()}`,
    clientId: oid(martin),
    invoiceKind: "standard",
    totalIncludingTax: 1000,
    date: new Date(),
    ...fields,
  });
}

const dashboard = async () => {
  const response = await dashboardRoute();
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  return (await response.json()).dashboard;
};

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Alpha");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  clio = String(
    (await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", mileageKm: 40000, createdBy: oid(A.admin.id) }))._id
  );
});

describe("garage dashboard", () => {
  it("counts the workshop, commercial and maintenance indicators of the company", async () => {
    const now = Date.now();
    await order({ repairOrder: { arrivalAt: new Date().toISOString() } }, "scheduled"); // expected today
    const waitingParts = await order({ teamUserIds: [A.technician.id], repairOrder: { arrivalAt: new Date(now - 3 * DAY).toISOString(), expectedCompletionAt: new Date(now - DAY).toISOString() } }, "waiting_parts"); // late
    await order({}, "ready");
    await order({}, "repairing");
    await order({}, "quote_sent");
    const delivered = await order({ repairOrder: { arrivalAt: new Date(now - 5 * DAY).toISOString(), expectedCompletionAt: new Date(now - 2 * DAY).toISOString() } }, "delivered"); // not late: gone
    expect(delivered).toBeTruthy();

    await Amendment.create({ companyId: A.companyId, projectId: oid(waitingParts), title: "Plaquettes", status: "sent", createdBy: oid(A.admin.id), number: "AVN-2026-001" });
    await Amendment.create({ companyId: A.companyId, projectId: oid(waitingParts), title: "Disques", status: "accepted", createdBy: oid(A.admin.id), number: "AVN-2026-002" });

    const later = new Date(now + 60 * 60 * 1000);
    await CalendarEvent.create({ companyId: A.companyId, title: "Vidange", start: new Date(now), end: later, vehicleId: oid(clio), clientId: oid(martin), createdBy: oid(A.admin.id), ownerId: oid(A.admin.id) });
    await CalendarEvent.create({ companyId: A.companyId, title: "Réunion", start: new Date(now), end: later, createdBy: oid(A.admin.id), ownerId: oid(A.admin.id) });

    await invoice({ status: "unpaid", dueDate: new Date(now + 10 * DAY) });
    await invoice({ status: "partial_paid", dueDate: new Date(now - 10 * DAY) });
    await invoice({ status: "paid" });
    await invoice({ status: "paid", invoiceKind: "credit_note" });

    const reminder = { companyId: A.companyId, vehicleId: oid(clio), clientId: oid(martin), kind: "service", status: "open", createdBy: oid(A.admin.id) };
    await VehicleReminder.collection.insertMany([
      { ...reminder, dueDate: new Date(now - 5 * DAY) },
      { ...reminder, dueDate: new Date(now + 10 * DAY) },
      { ...reminder, dueDate: new Date(now + 200 * DAY), estimatedDueDate: new Date(now + 20 * DAY) },
      { ...reminder, dueDate: new Date(now + 200 * DAY) },
      { ...reminder, dueDate: new Date(now - 5 * DAY), status: "done" },
    ]);

    const claim = { companyId: A.companyId, type: "accident", clientId: oid(martin), vehicleId: oid(clio), createdBy: oid(A.admin.id), deletedAt: null };
    await InsuranceClaim.collection.insertMany([
      { ...claim, number: "SIN-2026-001", status: "waiting_approval" },
      { ...claim, number: "SIN-2026-002", status: "repair_in_progress", projectId: oid(waitingParts) },
      { ...claim, number: "SIN-2026-003", status: "settled" },
      { ...claim, number: "SIN-2026-004", status: "new", deletedAt: new Date() },
    ]);

    const data = await dashboard();
    expect(data.claims).toEqual({ pending: 2, waitingApproval: 1 });
    expect(data.orders).toMatchObject({ expectedToday: 1, inWorkshop: 4, waitingApproval: 1, waitingInsurance: 0, waitingParts: 1, ready: 1, late: 1 });
    expect(data.orders.byStep).toEqual(expect.arrayContaining([{ step: "waiting_parts", count: 1 }, { step: "delivered", count: 1 }]));
    expect(data.additionalWorkPending).toBe(1);
    expect(data.appointmentsToday).toBe(1);
    expect(data.invoices).toEqual({ unpaid: 2, overdue: 1 });
    expect(data.reminders).toEqual({ overdue: 1, soon: 2 });

    // Field staff: only their own order; no invoices.
    session.user = A.technician;
    const mine = await dashboard();
    expect(mine.orders).toMatchObject({ inWorkshop: 1, waitingParts: 1, late: 1, ready: 0 });
    expect(mine.invoices).toBeNull();
    expect(mine.claims).toEqual({ pending: 1, waitingApproval: 0 });

    // Another company counts nothing of it.
    const other = await seedGarageTenant("Garage Beta");
    session.user = other.admin;
    const empty = await dashboard();
    expect(empty.orders).toMatchObject({ inWorkshop: 0, expectedToday: 0 });
    expect(empty.invoices).toEqual({ unpaid: 0, overdue: 0 });
    expect(empty.reminders).toEqual({ overdue: 0, soon: 0 });
  });

  it("is not found for other trades", async () => {
    await Company.updateOne({ _id: A.companyId }, { $set: { industryKey: "electrician" } });
    expect((await dashboardRoute()).status).toBe(404);
  });
});
