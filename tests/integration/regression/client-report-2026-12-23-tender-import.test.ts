/**
 * Client list 23 Dec 2026 §1 through the route handlers: a bordereau of 16 articles without price columns, imported
 * before the fix (no positions stored), is priced and exported complete; nothing is announced when nothing can be
 * written; the sender is linked to a contact of the company only.
 */
import { createHash } from "crypto";

import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import TenderDocument from "@/db/models/TenderDocument";
import { findContactByEmail, findContactMatches } from "@/db/repository/contact";
import { createTender, getTender } from "@/db/repository/tender";
import { responseInfoForCreate, tenderResponseView } from "@/db/repository/tender-response";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { processTenderExtraction } from "@/lib/tenders/process";
import { buildPlainBoq, PLAIN_BOQ_COUNT } from "@/tests/fixtures/tenders/plain-boq";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const session: { user: Record<string, unknown> | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as pricedFileRoute } from "@/app/api/tenders/[id]/priced-file/route";
import { PATCH as tenderRoute } from "@/app/api/tenders/[id]/route";

let A: Tenant;
let B: Tenant;
const originalDriver = process.env.STORAGE_DRIVER;
const request = (method: string, body?: unknown) => new NextRequest("http://localhost/x", { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function importPlain(response: Parameters<typeof responseInfoForCreate>[0] = {}) {
  const bytes = Buffer.from(await buildPlainBoq());
  const storageKey = buildCompanyStorageKey({ companyId: A.companyId, area: "tenders", fileName: "plain.pdf" });
  await getStorageDriver().putObject({ key: storageKey, body: bytes, contentType: "application/pdf" });
  const created = await createTender({
    companyId: A.companyId,
    scope: A.scope,
    createdBy: A.admin.id,
    title: "Lot 03",
    original: { storageKey, fileName: "plain.pdf", mimeType: "application/pdf", sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), pageCount: 1 },
    sourceType: "pdf_text",
    response: responseInfoForCreate(response, []),
  });
  if (!created.success) return created;
  await processTenderExtraction({ companyId: String(A.companyId), tenderId: String(created.data.tender._id) });
  return created;
}
async function importedId(response?: Parameters<typeof responseInfoForCreate>[0]) {
  const created = await importPlain(response);
  if (!created.success) throw new Error(created.message);
  return String(created.data.tender._id);
}
const price = (id: string) => TenderDocument.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { "rows.$[item].unitPriceExcludingTax": 2500 } }, { arrayFilters: [{ "item.kind": "item" }] });

beforeAll(async () => {
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_STORAGE_DIR = `${process.cwd()}/.local-storage/test-tender-import`;
  await startMongo();
});
afterAll(async () => {
  process.env.STORAGE_DRIVER = originalDriver;
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("a");
  B = await seedTenant("b");
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true } });
  session.user = { ...A.admin, locale: "fr" };
});

describe("priced file", () => {
  it("a tender imported before the fix gets its positions and every article is written", async () => {
    const id = await importedId();
    await price(id);
    await TenderDocument.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { zones: [], zonesFilledAt: null } });
    const response = await pricedFileRoute(request("POST"), ctx(id));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(JSON.stringify(body)).toContain(`"pricedCount":${PLAIN_BOQ_COUNT}`);
    expect(JSON.stringify(body)).toContain('"missing":[]');
    expect((await getTender({ companyId: A.companyId, id }))?.pricedFile?.storageKey).toBeTruthy();
  });

  it("no price typed: an error, and no file is stored", async () => {
    const id = await importedId();
    const response = await pricedFileRoute(request("POST"), ctx(id));
    expect(response.status).toBe(409);
    expect(JSON.stringify(await response.json())).toContain("tenderResponse.answer.noPrices");
    expect((await getTender({ companyId: A.companyId, id }))?.pricedFile?.storageKey ?? null).toBeNull();
  });
});

describe("sender", () => {
  it("is stored with its contact, edited later, and refuses a contact of another company", async () => {
    const own = await makeClient({ userId: A.admin.id, companyId: A.companyId, email: "moe@bureau.lu" });
    const foreign = await makeClient({ userId: B.admin.id, companyId: B.companyId, email: "autre@bureau.lu" });
    const id = await importedId({ senderEmail: "moe@bureau.lu", senderName: "Bureau MOE", senderPhone: "+352 1", senderClientId: String(own._id) });
    const before = (await getTender({ companyId: A.companyId, id }))!;
    expect(tenderResponseView(before).info).toMatchObject({ senderEmail: "moe@bureau.lu", senderName: "Bureau MOE", senderClientId: String(own._id) });

    const refused = await tenderRoute(request("PATCH", { response: { senderClientId: String(foreign._id) } }), ctx(id));
    expect(refused.status).toBe(400);
    const edited = await tenderRoute(request("PATCH", { response: { senderName: "Autre", senderClientId: null } }), ctx(id));
    expect(edited.status).toBe(200);
    const after = (await getTender({ companyId: A.companyId, id }))!;
    expect(tenderResponseView(after).info).toMatchObject({ senderName: "Autre", senderClientId: null, senderEmail: "moe@bureau.lu" });
    // The lines are autosaved on updatedAt.
    expect(new Date(after.updatedAt).getTime()).toBe(new Date(before.updatedAt).getTime());
    expect((await importPlain({ senderClientId: String(foreign._id) })).success).toBe(false);
  });

  it("an existing contact is found by its e-mail", async () => {
    const own = await makeClient({ userId: A.admin.id, companyId: A.companyId, email: "moe@bureau.lu" });
    await makeClient({ userId: B.admin.id, companyId: B.companyId, email: "moe@bureau.lu" });
    const found = await findContactMatches({ scope: A.scope, email: "MOE@bureau.lu", includeClients: true, includeSuppliers: true });
    expect(found.map((item) => item._id)).toEqual([String(own._id)]);
    expect(String((await findContactByEmail({ scope: A.scope, email: "moe@bureau.lu" }))?.clientId)).toBe(String(own._id));
    await makeClient({ userId: A.admin.id, companyId: A.companyId, email: "moe@bureau.lu" });
    expect(await findContactByEmail({ scope: A.scope, email: "moe@bureau.lu" })).toBeNull();
  });
});
