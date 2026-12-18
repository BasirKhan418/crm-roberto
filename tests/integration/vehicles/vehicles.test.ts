/**
 * Garage sector (section 4) through the REAL route handlers (session mocked):
 * - vehicles belong to a customer (several per customer), one plate per company, searchable, scoped to the company;
 * - a quote / invoice / repair order records its vehicle (snapshot printed on the PDF) and the mileage read that day,
 *   which also updates the vehicle when newer; a vehicle of another customer is refused and nothing is saved;
 * - converting a quote keeps its vehicle and repair order on the invoice;
 * - maintenance reminders: completing a recurring one creates the next (months and km), archiving cancels them;
 * - vehicle documents are client attachments tagged with the vehicle and a category.
 */
import { addMonths } from "@/lib/vehicles/format";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { makeClient, makeProject, makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listVehiclesRoute, POST as createVehicleRoute } from "@/app/api/vehicles/route";
import { DELETE as archiveVehicleRoute, GET as getVehicleRoute, PATCH as patchVehicleRoute } from "@/app/api/vehicles/[id]/route";
import { POST as createReminderRoute } from "@/app/api/vehicles/[id]/reminders/route";
import { PATCH as patchReminderRoute } from "@/app/api/vehicles/[id]/reminders/[reminderId]/route";
import { GET as dueRemindersRoute } from "@/app/api/vehicles/reminders/route";
import { GET as listAttachmentsRoute, POST as createAttachmentRoute } from "@/app/api/clients/[id]/attachments/route";
import { POST as createQuoteRoute } from "@/app/api/quotes/route";
import { PATCH as patchQuoteRoute } from "@/app/api/quotes/[id]/route";
import { POST as createInvoiceRoute } from "@/app/api/invoices/route";
import { POST as createProjectRoute } from "@/app/api/projects/route";

let A: Tenant;
let B: Tenant;
let martin: string;
let dupont: string;
let clientB: string;

const reminderParams = (id: string, reminderId: string) => ({ params: Promise.resolve({ id, reminderId }) });
const line = { name: "Vidange + filtre", quantity: 1, unitPriceExcludingTax: 8900, vatRate: 17 };

async function newVehicle(body: Record<string, unknown>, user: SessionUser = A.admin) {
  session.user = user;
  const response = await createVehicleRoute(request("/api/vehicles", "POST", body));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item as { _id: string; plate: string; mileageKm: number | null; clientId: string };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Garage Alpha");
  B = await seedTenant("Garage Beta");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.businessCenter": true } });
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean.martin@client.test" }))._id);
  dupont = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Marie Dupont" }))._id);
  clientB = String((await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta client" }))._id);
  session.user = A.admin;
});

describe("vehicles", () => {
  it("creates several vehicles per customer, normalises the plate and refuses a duplicate plate in the company", async () => {
    const clio = await newVehicle({ clientId: martin, plate: " ab-123 cd ", make: "Renault", model: "Clio V", vin: "vf1rja00a12345678", mileageKm: 45200 });
    expect(clio).toMatchObject({ plate: "AB-123 CD", mileageKm: 45200, clientId: martin });
    await newVehicle({ clientId: martin, plate: "EF-456-GH", make: "Peugeot", model: "208" });

    const duplicate = await createVehicleRoute(request("/api/vehicles", "POST", { clientId: dupont, plate: "AB 123-CD" }));
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).message).toContain("vehicles.errors.plateTaken");

    // Another company may register the same plate (plates are unique per company only).
    await newVehicle({ clientId: clientB, plate: "AB-123-CD" }, B.admin);

    const stored = await Vehicle.findById(clio._id).lean<{ vin: string; plateKey: string; mileageHistory: Array<{ km: number; source: string }> }>();
    expect(stored).toMatchObject({ vin: "VF1RJA00A12345678", plateKey: "AB123CD" });
    expect(stored!.mileageHistory).toEqual([expect.objectContaining({ km: 45200, source: "vehicle" })]);

    session.user = A.admin;
    const ofMartin = await (await listVehiclesRoute(request(`/api/vehicles?clientId=${martin}`))).json();
    expect(ofMartin.items.map((item: { plate: string }) => item.plate).sort()).toEqual(["AB-123 CD", "EF-456-GH"]);
    const search = await (await listVehiclesRoute(request("/api/vehicles?q=peugeot"))).json();
    expect(search.items.map((item: { plate: string }) => item.plate)).toEqual(["EF-456-GH"]);
    const byPlate = await (await listVehiclesRoute(request("/api/vehicles?q=ab123"))).json();
    expect(byPlate.items).toHaveLength(1);
  });

  it("validates the VIN and refuses a customer of another company; other companies never see the vehicle", async () => {
    const badVin = await createVehicleRoute(request("/api/vehicles", "POST", { clientId: martin, plate: "XX-1", vin: "VF1RJA00O12345678" }));
    expect(badVin.status).toBe(400);
    const foreignClient = await createVehicleRoute(request("/api/vehicles", "POST", { clientId: clientB, plate: "XX-2" }));
    expect(foreignClient.status).toBe(404);

    const clio = await newVehicle({ clientId: martin, plate: "AB-123-CD" });
    session.user = B.admin;
    expect((await getVehicleRoute(request(`/api/vehicles/${clio._id}`), params(clio._id))).status).toBe(404);
    expect((await patchVehicleRoute(request(`/api/vehicles/${clio._id}`, "PATCH", { model: "Hack" }), params(clio._id))).status).toBe(404);
    expect((await (await listVehiclesRoute(request("/api/vehicles"))).json()).items).toEqual([]);
  });

  it("a read-only user can read vehicles but not create, edit or archive them", async () => {
    const clio = await newVehicle({ clientId: martin, plate: "AB-123-CD" });
    const reader = await makeUser({ companyId: A.companyId, role: "read_only" });
    session.user = { id: String(reader._id), name: String(reader.name), email: String(reader.email), role: "read_only", companyId: String(A.companyId) };
    expect((await listVehiclesRoute(request("/api/vehicles"))).status).toBe(200);
    expect((await getVehicleRoute(request(`/api/vehicles/${clio._id}`), params(clio._id))).status).toBe(200);
    expect((await createVehicleRoute(request("/api/vehicles", "POST", { clientId: martin, plate: "ZZ-9" }))).status).toBe(403);
    expect((await patchVehicleRoute(request(`/api/vehicles/${clio._id}`, "PATCH", { model: "X" }), params(clio._id))).status).toBe(403);
    expect((await archiveVehicleRoute(request(`/api/vehicles/${clio._id}`, "DELETE"), params(clio._id))).status).toBe(403);
    expect((await createReminderRoute(request(`/api/vehicles/${clio._id}/reminders`, "POST", { kind: "service", dueDate: "2027-01-01" }), params(clio._id))).status).toBe(403);
  });
});

describe("documents with a vehicle", () => {
  it("records the vehicle on a quote with the day's mileage, updates the vehicle, and refuses another customer's vehicle", async () => {
    const clio = await newVehicle({ clientId: martin, plate: "AB-123-CD", make: "Renault", model: "Clio V", mileageKm: 45200 });

    const refused = await createQuoteRoute(request("/api/quotes", "POST", { clientId: dupont, lineItems: [line], vehicleId: clio._id }));
    expect(refused.status).toBe(400);
    expect((await refused.json()).message).toContain("vehicles.errors.otherClient");
    expect(await Quote.countDocuments({ companyId: A.companyId })).toBe(0);

    const created = await createQuoteRoute(request("/api/quotes", "POST", { clientId: martin, lineItems: [line], vehicleId: clio._id, vehicleMileageKm: 46100 }));
    expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
    const quoteId = (await created.json()).data._id as string;
    const quote = await Quote.findById(quoteId).lean<{ vehicleId: mongoose.Types.ObjectId; vehicleSnapshot: Record<string, unknown> }>();
    expect(String(quote!.vehicleId)).toBe(clio._id);
    expect(quote!.vehicleSnapshot).toMatchObject({ plate: "AB-123-CD", make: "Renault", model: "Clio V", mileageKm: 46100 });

    const vehicle = await Vehicle.findById(clio._id).lean<{ mileageKm: number; mileageHistory: Array<{ km: number; source: string }> }>();
    expect(vehicle!.mileageKm).toBe(46100);
    expect(vehicle!.mileageHistory.map((entry) => [entry.km, entry.source])).toEqual([
      [45200, "vehicle"],
      [46100, "quote"],
    ]);

    // An older reading is kept on the document only: the vehicle keeps its latest mileage.
    const patched = await patchQuoteRoute(request(`/api/quotes/${quoteId}`, "PATCH", { vehicleMileageKm: 40000 }), params(quoteId));
    expect(patched.status).toBe(200);
    expect((await Quote.findById(quoteId).lean<{ vehicleSnapshot: { mileageKm: number } }>())!.vehicleSnapshot.mileageKm).toBe(40000);
    expect((await Vehicle.findById(clio._id).lean<{ mileageKm: number }>())!.mileageKm).toBe(46100);

    // Changing the customer drops the previous customer's vehicle.
    const moved = await patchQuoteRoute(request(`/api/quotes/${quoteId}`, "PATCH", { clientId: dupont }), params(quoteId));
    expect(moved.status).toBe(200);
    expect((await Quote.findById(quoteId).lean<{ vehicleId: unknown }>())!.vehicleId).toBeNull();
  });

  it("a repair order carries its vehicle; its quote converted to an invoice keeps the vehicle and the repair order", async () => {
    const clio = await newVehicle({ clientId: martin, plate: "AB-123-CD", make: "Renault", model: "Clio V" });
    const order = await createProjectRoute(request("/api/projects", "POST", { name: "Freins avant", clientId: martin, vehicleId: clio._id, vehicleMileageKm: 47000 }));
    expect(order.status, JSON.stringify(await order.clone().json())).toBe(201);
    const projectId = (await order.json()).item._id as string;
    expect((await Project.findById(projectId).lean<{ vehicleSnapshot: { plate: string; mileageKm: number } }>())!.vehicleSnapshot).toMatchObject({ plate: "AB-123-CD", mileageKm: 47000 });

    // The repair order must belong to the same customer.
    const otherProject = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: dupont, number: "OR-9" }))._id);
    const wrongProject = await createQuoteRoute(request("/api/quotes", "POST", { clientId: martin, lineItems: [line], projectId: otherProject }));
    expect(wrongProject.status).toBe(400);

    const created = await createQuoteRoute(request("/api/quotes", "POST", { clientId: martin, lineItems: [line], vehicleId: clio._id, projectId }));
    expect(created.status).toBe(201);
    const quoteId = (await created.json()).data._id as string;
    await Quote.updateOne({ _id: quoteId }, { $set: { status: "accepted", signedStatus: "signed" } });

    const converted = await createInvoiceRoute(request("/api/invoices", "POST", { quoteId }));
    expect(converted.status, JSON.stringify(await converted.clone().json())).toBe(201);
    const invoice = await Invoice.findById((await converted.json()).data._id).lean<{ vehicleId: mongoose.Types.ObjectId; vehicleSnapshot: { plate: string }; projectId: mongoose.Types.ObjectId }>();
    expect(String(invoice!.vehicleId)).toBe(clio._id);
    expect(invoice!.vehicleSnapshot.plate).toBe("AB-123-CD");
    expect(String(invoice!.projectId)).toBe(projectId);

    // The vehicle page lists the repair order, the quote and the invoice.
    const detail = await (await getVehicleRoute(request(`/api/vehicles/${clio._id}`), params(clio._id))).json();
    expect(detail.history.projects.map((row: { _id: string }) => row._id)).toEqual([projectId]);
    expect(detail.history.quotes.map((row: { _id: string }) => row._id)).toEqual([quoteId]);
    expect(detail.history.invoices).toHaveLength(1);
  });

  it("a standalone invoice records the vehicle; a vehicle of another company is unknown", async () => {
    const clio = await newVehicle({ clientId: martin, plate: "AB-123-CD" });
    const foreign = await newVehicle({ clientId: clientB, plate: "ZZ-999-ZZ" }, B.admin);
    session.user = A.admin;
    const dueDate = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);

    const unknown = await createInvoiceRoute(request("/api/invoices", "POST", { clientId: martin, subject: "Entretien", dueDate, lineItems: [line], vehicleId: foreign._id }));
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).message).toContain("vehicles.errors.notFound");

    const created = await createInvoiceRoute(request("/api/invoices", "POST", { clientId: martin, subject: "Entretien", dueDate, lineItems: [line], vehicleId: clio._id, vehicleMileageKm: 50000 }));
    expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
    const invoice = await Invoice.findById((await created.json()).data._id).lean<{ vehicleSnapshot: { plate: string; mileageKm: number } }>();
    expect(invoice!.vehicleSnapshot).toMatchObject({ plate: "AB-123-CD", mileageKm: 50000 });
  });
});

describe("maintenance reminders", () => {
  it("completing a recurring reminder creates the next one (months from the day it was done, km from the reading: garage report G5)", async () => {
    const clio = await newVehicle({ clientId: martin, plate: "AB-123-CD", mileageKm: 58000 });
    const created = await createReminderRoute(
      request(`/api/vehicles/${clio._id}/reminders`, "POST", { kind: "service", dueDate: "2027-03-15", dueMileageKm: 60000, intervalMonths: 12, intervalKm: 15000, notifyCustomer: true }),
      params(clio._id)
    );
    expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
    const reminder = (await created.json()).item as { _id: string; leadDays: number; status: string };
    expect(reminder).toMatchObject({ status: "open", leadDays: 14 });

    const done = await patchReminderRoute(request(`/api/vehicles/${clio._id}/reminders/${reminder._id}`, "PATCH", { action: "complete", completedMileageKm: 59800 }), reminderParams(clio._id, reminder._id));
    expect(done.status).toBe(200);
    const result = await done.json();
    expect(result.item).toMatchObject({ status: "done", completedMileageKm: 59800 });
    expect(result.next).toMatchObject({ kind: "service", status: "open", dueMileageKm: 74800, intervalMonths: 12, notifyCustomer: true });
    // Garage report 18 Dec 2026 (G5): done early (before 2027-03-15) → next = completion day + 12 months.
    expect(result.next.dueDate.slice(0, 10)).toBe(addMonths(new Date(), 12).toISOString().slice(0, 10));
    expect((await Vehicle.findById(clio._id).lean<{ mileageKm: number }>())!.mileageKm).toBe(59800);

    // A closed reminder cannot be completed twice.
    const again = await patchReminderRoute(request(`/api/vehicles/${clio._id}/reminders/${reminder._id}`, "PATCH", { action: "complete" }), reminderParams(clio._id, reminder._id));
    expect(again.status).toBe(409);
  });

  it("a one-off reminder has no next; the due list shows open reminders within the window; archiving cancels them", async () => {
    const clio = await newVehicle({ clientId: martin, plate: "AB-123-CD" });
    const soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
    const tyres = (await (await createReminderRoute(request(`/api/vehicles/${clio._id}/reminders`, "POST", { kind: "tyres", label: "Pneus hiver", dueDate: soon }), params(clio._id))).json()).item;
    await createReminderRoute(request(`/api/vehicles/${clio._id}/reminders`, "POST", { kind: "inspection", dueDate: later }), params(clio._id));

    const due = await (await dueRemindersRoute(request("/api/vehicles/reminders?days=30"))).json();
    expect(due.items.map((item: { _id: string; plate: string }) => [item._id, item.plate])).toEqual([[tyres._id, "AB-123-CD"]]);

    const done = await (await patchReminderRoute(request(`/api/vehicles/${clio._id}/reminders/${tyres._id}`, "PATCH", { action: "complete" }), reminderParams(clio._id, tyres._id))).json();
    expect(done.next).toBeNull();

    expect((await archiveVehicleRoute(request(`/api/vehicles/${clio._id}`, "DELETE"), params(clio._id))).status).toBe(200);
    expect(await VehicleReminder.countDocuments({ vehicleId: clio._id, status: "open" })).toBe(0);
    expect((await (await listVehiclesRoute(request("/api/vehicles"))).json()).items).toEqual([]);
    // An archived vehicle can no longer be put on a document.
    const quote = await createQuoteRoute(request("/api/quotes", "POST", { clientId: martin, lineItems: [line], vehicleId: clio._id }));
    expect(quote.status).toBe(400);
  });
});

describe("vehicle documents", () => {
  it("are client attachments tagged with the vehicle and a category, listed per vehicle", async () => {
    const clio = await newVehicle({ clientId: martin, plate: "AB-123-CD" });
    const attach = (body: Record<string, unknown>) =>
      createAttachmentRoute(
        request(`/api/clients/${martin}/attachments`, "POST", { fileName: "file.jpg", fileUrl: "https://storage.test/x.jpg", fileType: "image/jpeg", fileSize: 1200, s3Key: buildCompanyStorageKey({ companyId: A.companyId, area: "client-attachments", fileName: String(body.fileName ?? "file.jpg") }), ...body }),
        params(martin)
      );
    expect((await attach({ vehicleId: clio._id, category: "registration", fileName: "carte-grise.pdf", fileType: "application/pdf" })).status).toBe(201);
    expect((await attach({ vehicleId: clio._id, category: "damage_photo", fileName: "rayure.jpg" })).status).toBe(201);
    expect((await attach({ fileName: "contrat.pdf", fileType: "application/pdf" })).status).toBe(201);

    // A vehicle of another customer is refused.
    const other = await newVehicle({ clientId: dupont, plate: "EF-456-GH" });
    session.user = A.admin;
    expect((await attach({ vehicleId: other._id, category: "photo" })).status).toBe(404);

    const ofVehicle = await (await listAttachmentsRoute(request(`/api/clients/${martin}/attachments?vehicleId=${clio._id}`), params(martin))).json();
    expect(ofVehicle.data.map((item: { fileName: string; category: string }) => [item.fileName, item.category]).sort()).toEqual([
      ["carte-grise.pdf", "registration"],
      ["rayure.jpg", "damage_photo"],
    ]);
    const all = await (await listAttachmentsRoute(request(`/api/clients/${martin}/attachments`), params(martin))).json();
    expect(all.data).toHaveLength(3);
  });
});
