/**
 * Garage sector, phase 2 slice 3 (automotive requirements §6) through the REAL route handlers (session mocked):
 * - the reception draft is created on first save with the order's customer, vehicle and planned arrival, then merged;
 *   a photo of another order is refused;
 * - the customer's on-site signature freezes it: PDF stored with its sha256, one immutable Document of the order and the
 *   customer, mileage recorded on the vehicle, the order moved from "scheduled" to "received"; nothing changes after;
 * - an invalid signature is refused and nothing is signed; the PDF route checks the hash (tampering → 500);
 * - another company, or a trade without vehicles, gets 404.
 */
import { mkdtemp, rm, writeFile } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import Project from "@/db/models/Project";
import ProjectMedia from "@/db/models/ProjectMedia";
import Vehicle from "@/db/models/Vehicle";
import VehicleReception from "@/db/models/VehicleReception";
import { BLANK_SIGNATURE_DATA_URL, SIGNATURE_DATA_URL } from "@/tests/fixtures/signatures/signature";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createProjectRoute } from "@/app/api/projects/route";
import { GET as pdfRoute } from "@/app/api/projects/[id]/reception/pdf/route";
import { GET as getRoute, PUT as putRoute } from "@/app/api/projects/[id]/reception/route";
import { POST as signRoute } from "@/app/api/projects/[id]/reception/sign/route";

let A: Tenant;
let martin: string;
let clio: string;
let orderId: string;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

const put = (body: unknown, id = orderId) => putRoute(request(`/api/projects/${id}/reception`, "PUT", body), params(id));
const sign = (body: unknown, id = orderId) => signRoute(request(`/api/projects/${id}/reception/sign`, "POST", body), params(id));

beforeAll(async () => {
  await startMongo();
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-reception-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
});
afterAll(async () => {
  await stopMongo();
  await rm(storageDir, { recursive: true, force: true });
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
});
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Alpha");
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean.martin@client.test" }))._id);
  clio = String(
    (await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", mileageKm: 40000, createdBy: new mongoose.Types.ObjectId(A.admin.id) }))._id
  );
  session.user = A.admin;
  const created = await createProjectRoute(
    request("/api/projects", "POST", { name: "Révision", clientId: martin, vehicleId: clio, repairOrder: { arrivalAt: "2026-12-17T08:00:00.000Z", pickupAt: "2026-12-18T17:00:00.000Z" } })
  );
  expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
  orderId = (await created.json()).item._id;
});

describe("vehicle reception report", () => {
  it("creates the draft with the order's data, merges saves and refuses a photo of another order", async () => {
    expect((await (await getRoute(request(`/api/projects/${orderId}/reception`), params(orderId))).json()).item).toBeNull();
    const first = await put({ mileageKm: 41250, fuelEighths: 5, warningLights: ["engine", "engine"], accessories: ["spare_wheel"] });
    expect(first.status, JSON.stringify(await first.clone().json())).toBe(200);
    const draft = (await first.json()).item;
    expect(draft).toMatchObject({ status: "draft", vehicleId: clio, clientId: martin, mileageKm: 41250, fuelEighths: 5, warningLights: ["engine"], arrivalAt: "2026-12-17T08:00:00.000Z", expectedPickupAt: "2026-12-18T17:00:00.000Z" });

    const second = await (await put({ damages: [{ zone: "front", kind: "scratch", description: "Pare-choc rayé" }], keysCount: 2 })).json();
    expect(second.item).toMatchObject({ mileageKm: 41250, keysCount: 2, damages: [expect.objectContaining({ zone: "front", description: "Pare-choc rayé" })] });

    const otherOrder = await Project.create({ companyId: A.companyId, number: "OR-X", name: "x", clientId: martin, createdBy: new mongoose.Types.ObjectId(A.admin.id) });
    const foreignPhoto = await ProjectMedia.collection.insertOne({ companyId: A.companyId, projectId: otherOrder._id, deletedAt: null });
    const refused = await put({ damages: [{ zone: "rear", mediaIds: [String(foreignPhoto.insertedId)] }] });
    expect(refused.status).toBe(400);
    expect(await VehicleReception.countDocuments({ companyId: A.companyId })).toBe(1);
  });

  it("signs on site: PDF + document, mileage on the vehicle, order received; frozen afterwards", async () => {
    await put({ mileageKm: 41250, fuelEighths: 6, reportedIssues: "Bruit au freinage", damages: [{ zone: "left", kind: "dent" }] });

    expect((await sign({ signerName: "Jean Martin", signatureDataUrl: BLANK_SIGNATURE_DATA_URL })).status).toBe(400);
    expect((await VehicleReception.findOne({ companyId: A.companyId }).lean<{ status: string }>())!.status).toBe("draft");

    const signed = await sign({ signerName: "Jean Martin", signerEmail: "Jean.Martin@client.test", signatureDataUrl: SIGNATURE_DATA_URL });
    expect(signed.status, JSON.stringify(await signed.clone().json())).toBe(200);
    const item = (await signed.json()).item;
    expect(item).toMatchObject({ status: "signed", hasPdf: true, signature: { signerName: "Jean Martin", signerEmail: "jean.martin@client.test" } });
    expect(item.documentId).toBeTruthy();
    expect(JSON.stringify(item)).not.toContain("companies/");

    const doc = await DocumentModel.findOne({ _id: item.documentId, companyId: A.companyId }).lean<{ projectId: unknown; clientId: unknown; immutable: boolean }>();
    expect(String(doc!.projectId)).toBe(orderId);
    expect(String(doc!.clientId)).toBe(martin);
    expect(doc!.immutable).toBe(true);

    const vehicle = await Vehicle.findOne({ _id: clio, companyId: A.companyId }).lean<{ mileageKm: number }>();
    expect(vehicle!.mileageKm).toBe(41250);
    const order = await Project.findOne({ _id: orderId, companyId: A.companyId }).lean<{ workflowStep: string; vehicleSnapshot: { mileageKm: number } }>();
    expect(order!.workflowStep).toBe("received");
    expect(order!.vehicleSnapshot.mileageKm).toBe(41250);

    expect((await put({ notes: "trop tard" })).status).toBe(409);
    expect((await sign({ signerName: "Jean Martin", signatureDataUrl: SIGNATURE_DATA_URL })).status).toBe(409);

    const download = await pdfRoute(request(`/api/projects/${orderId}/reception/pdf`), params(orderId));
    expect([200, 302, 307]).toContain(download.status);

    // Tampering with the stored PDF is detected.
    const stored = await VehicleReception.findOne({ companyId: A.companyId }).lean<{ pdfStorageKey: string }>();
    await writeFile(path.join(storageDir, stored!.pdfStorageKey), "tampered");
    expect((await pdfRoute(request(`/api/projects/${orderId}/reception/pdf`), params(orderId))).status).toBe(500);
  });

  it("is not found for another company or a trade without vehicles", async () => {
    await put({ mileageKm: 1 });
    const other = await seedGarageTenant("Garage Beta");
    session.user = other.admin;
    expect((await getRoute(request(`/api/projects/${orderId}/reception`), params(orderId))).status).toBe(404);
    session.user = A.admin;
    await Company.updateOne({ _id: A.companyId }, { $set: { industryKey: "electrician" } });
    expect((await getRoute(request(`/api/projects/${orderId}/reception`), params(orderId))).status).toBe(404);
  });
});
