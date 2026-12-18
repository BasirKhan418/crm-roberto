/**
 * Garage sector, phase 2 slice 4 (automotive requirements §14): "Contrôle et restitution" through the REAL route handlers:
 * - the garage fields (final mileage, test drive, recommendations) are saved and merged on the draft;
 * - the on-site signature records the final mileage on the vehicle and the PDF carries the garage title and block;
 * - a lower final mileage never rolls the vehicle back.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CompletionReport from "@/db/models/CompletionReport";
import Vehicle from "@/db/models/Vehicle";
import { SIGNATURE_DATA_URL } from "@/tests/fixtures/signatures/signature";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { extractPdfText } from "@/tests/setup/pdf-text";

import { readStored } from "../construction/b6-helpers";
import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as createProjectRoute } from "@/app/api/projects/route";
import { GET as getRoute, PATCH as patchRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/route";
import { POST as signOnsiteRoute } from "@/app/api/projects/[id]/completion-reports/[reportId]/sign-onsite/route";
import { POST as createRoute } from "@/app/api/projects/[id]/completion-reports/route";

let A: Tenant;
let martin: string;
let clio: string;
let orderId: string;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

const ctx = ({ reportId }: { reportId: string }) => ({ params: Promise.resolve({ id: orderId, reportId }) });
const base = () => `/api/projects/${orderId}/completion-reports`;

async function createDraft() {
  const response = await createRoute(request(base(), "POST", { completionDate: "2026-12-18" }), params(orderId));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  return (await response.json()).item._id as string;
}
const patch = (reportId: string, body: unknown) => patchRoute(request(`${base()}/${reportId}`, "PATCH", body), ctx({ reportId }));
const sign = (reportId: string) =>
  signOnsiteRoute(request(`${base()}/${reportId}/sign-onsite`, "POST", { signerName: "Jean Martin", signerEmail: "jean.martin@client.test", signatureDataUrl: SIGNATURE_DATA_URL }), ctx({ reportId }));

beforeAll(async () => {
  await startMongo();
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-garage-completion-"));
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
  const created = await createProjectRoute(request("/api/projects", "POST", { name: "Freins avant", clientId: martin, vehicleId: clio }));
  expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
  orderId = (await created.json()).item._id;
});

describe("garage quality control and restitution", () => {
  it("saves and merges the garage fields on the draft", async () => {
    const reportId = await createDraft();
    const first = await patch(reportId, { garage: { finalMileageKm: 40120, testDrive: true } });
    expect(first.status, JSON.stringify(await first.clone().json())).toBe(200);
    await patch(reportId, { garage: { recommendations: "Prévoir pneus arrière" } });
    const item = (await (await getRoute(request(`${base()}/${reportId}`), ctx({ reportId }))).json()).item;
    expect(item.garage).toEqual({ finalMileageKm: 40120, testDrive: true, testDriveNotes: null, recommendations: "Prévoir pneus arrière", keysHandedOver: null }); // G1: keys handed over (not answered yet)

    expect((await patch(reportId, { garage: { finalMileageKm: -5 } })).status).toBe(400);
  });

  it("signing records the final mileage on the vehicle and prints the garage report", async () => {
    const reportId = await createDraft();
    await patch(reportId, { garage: { finalMileageKm: 40180, testDrive: true, testDriveNotes: "RAS", recommendations: "Vidange dans 5000 km" } });
    const signed = await sign(reportId);
    expect(signed.status, JSON.stringify(await signed.clone().json())).toBe(200);

    const vehicle = await Vehicle.findOne({ _id: clio, companyId: A.companyId }).lean<{ mileageKm: number }>();
    expect(vehicle!.mileageKm).toBe(40180);

    const stored = await CompletionReport.findOne({ _id: reportId, companyId: A.companyId }).lean<{ pdfStorageKey: string }>();
    const bytes = await readStored(stored!.pdfStorageKey);
    const text = (await extractPdfText(bytes)).join("\n");
    expect(text).toContain("Contrôle et restitution");
    expect(text).toContain("40");
    expect(text).toContain("Vidange dans 5000 km");
  });

  it("a lower final mileage does not roll the vehicle back", async () => {
    const reportId = await createDraft();
    await patch(reportId, { garage: { finalMileageKm: 39000 } });
    expect((await sign(reportId)).status).toBe(200);
    const vehicle = await Vehicle.findOne({ _id: clio, companyId: A.companyId }).lean<{ mileageKm: number }>();
    expect(vehicle!.mileageKm).toBe(40000);
  });
});
