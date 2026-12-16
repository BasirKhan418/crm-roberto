/**
 * Garage sector, phase 5 slice 2 (§19): claim documents with kind "auto" through the REAL route handlers, OCR stubbed.
 * - the file name gives the kind (suggested), the first page when the name says nothing; the AI only with the option;
 * - PATCH confirms or changes the kind (no longer suggested) and the documents-module category follows.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import Vehicle from "@/db/models/Vehicle";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});
const ocr = { text: "" };
vi.mock("@/lib/garage/ocr", () => ({ recognizeScanText: vi.fn(async () => ocr.text) }));

import { PATCH as kindRoute } from "@/app/api/claims/[id]/documents/[documentId]/route";
import { GET as listRoute, POST as addRoute } from "@/app/api/claims/[id]/documents/route";
import { POST as createClaimRoute } from "@/app/api/claims/route";

let A: Tenant;
let claimId: string;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;

async function add(fileName: string, mimeType = "application/pdf") {
  const key = buildCompanyStorageKey({ companyId: A.companyId, area: "documents", fileName });
  await getStorageDriver().putObject({ key, body: Buffer.from("%PDF-1.4 scan"), contentType: mimeType });
  const response = await addRoute(request(`/api/claims/${claimId}/documents`, "POST", { storageKey: key, fileName, mimeType, kind: "auto" }), params(claimId));
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
  const documents = (await (await listRoute(request(`/api/claims/${claimId}/documents`), params(claimId))).json()).documents as Array<{ _id: string; fileName: string; kind: string; suggested: boolean }>;
  return documents.find((document) => document.fileName === fileName)!;
}

beforeAll(async () => {
  await startMongo();
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-claim-classify-"));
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
  ocr.text = "";
  A = await seedGarageTenant("Garage Alpha");
  session.user = A.admin;
  const martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin" }))._id);
  const clio = String((await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", createdBy: new mongoose.Types.ObjectId(A.admin.id) }))._id);
  claimId = (await (await createClaimRoute(request("/api/claims", "POST", { type: "accident", clientId: martin, vehicleId: clio }))).json()).item._id;
});

describe("claim document classification", () => {
  it("suggests from the file name, then the first page; AI only with the option", async () => {
    expect(await add("Devis-carrosserie.pdf")).toMatchObject({ kind: "quotation", suggested: true });
    expect(await add("photo.jpg", "image/jpeg")).toMatchObject({ kind: "photo", suggested: true });

    ocr.text = "CONSTAT AMIABLE D'ACCIDENT AUTOMOBILE";
    expect(await add("scan-001.pdf")).toMatchObject({ kind: "accident_report", suggested: true });

    ocr.text = "illisible";
    expect(await add("scan-002.pdf")).toMatchObject({ kind: "other", suggested: true });
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.aiGarageAssist": true } });
    const viaAi = await add("scan-003.pdf");
    expect(viaAi).toMatchObject({ kind: "expert_report", suggested: true });
    expect((await DocumentModel.findById(viaAi._id).lean<{ category: string }>())!.category).toBe("report");
  });

  it("PATCH confirms or changes the kind; the category follows", async () => {
    const document = await add("Devis-carrosserie.pdf");
    const changed = await kindRoute(request(`/api/claims/${claimId}/documents/${document._id}`, "PATCH", { kind: "invoice" }), { params: Promise.resolve({ id: claimId, documentId: document._id }) });
    expect(changed.status, JSON.stringify(await changed.clone().json())).toBe(200);
    const item = (await changed.json()).item;
    expect(item.documents.find((ref: { documentId: string }) => ref.documentId === document._id)).toMatchObject({ kind: "invoice", suggested: false });
    expect(item.history[0]).toMatchObject({ kind: "document", from: "quotation", to: "invoice" });
    expect((await DocumentModel.findById(document._id).lean<{ category: string }>())!.category).toBe("invoice");

    const unknown = new mongoose.Types.ObjectId().toString();
    expect((await kindRoute(request(`/api/claims/${claimId}/documents/${unknown}`, "PATCH", { kind: "invoice" }), { params: Promise.resolve({ id: claimId, documentId: unknown }) })).status).toBe(404);
    expect((await kindRoute(request(`/api/claims/${claimId}/documents/${document._id}`, "PATCH", { kind: "auto" }), { params: Promise.resolve({ id: claimId, documentId: document._id }) })).status).toBe(400);
  });
});
