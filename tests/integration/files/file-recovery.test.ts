/**
 * Client report 29 Dec 2026, through the real route handlers: a file missing from the storage never gives a server error
 * or a storage page, documents ROBY-HUB draws itself are drawn again, and an administrator puts originals back in every
 * module at once — by content, without replacing anything, one company at a time.
 */
import { createHash } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import TenderDocument from "@/db/models/TenderDocument";
import { FILE_COLLECTIONS, FILE_FIELD, healTenderOriginals } from "@/db/repository/file-recovery";
import { TENANT_COLLECTIONS } from "@/lib/exports/tenant-collections";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey, type StorageArea } from "@/lib/storage/keys";
import { makeTender } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});
const browser: { headers: Record<string, string> | null } = { headers: null };
vi.mock("next/headers", () => ({ headers: async () => new Headers(browser.headers ?? {}), cookies: async () => ({ get: () => undefined }) }));

import { GET as downloadRoute } from "@/app/api/documents/[id]/versions/[versionId]/download/route";
import { POST as restoreRoute } from "@/app/api/settings/files/restore/route";
import { GET as checkRoute } from "@/app/api/settings/files/route";
import { POST as uploadUrlRoute } from "@/app/api/settings/files/upload-url/route";
import { GET as originalRoute } from "@/app/api/tenders/[id]/original/route";
import { POST as pricedRoute } from "@/app/api/tenders/[id]/priced-file/route";

let A: Tenant;
let B: Tenant;
let storageDir: string;
const previousDir = process.env.LOCAL_STORAGE_DIR;
const PDF = Buffer.from("%PDF-1.4 the original of the client");
const sha = (body: Buffer) => createHash("sha256").update(body).digest("hex");

const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });
async function as<T>(user: SessionUser, run: () => Promise<T>): Promise<T> {
  session.user = user;
  try {
    return await run();
  } finally {
    session.user = null;
  }
}
const keyIn = (tenant: Tenant, area: StorageArea, name: string) => buildCompanyStorageKey({ companyId: tenant.companyId, area, fileName: name });
const put = (key: string, body: Buffer) => getStorageDriver().putObject({ key, body, contentType: "application/pdf" });
const document = (tenant: Tenant, key: string, extra: Record<string, unknown> = {}, name = "Plan") =>
  DocumentModel.create({ companyId: tenant.companyId, name, createdBy: tenant.admin.id, versions: [{ version: 1, storageKey: key, fileName: "plan.pdf", mimeType: "application/pdf", size: PDF.length, uploadedBy: tenant.admin.id, uploadedAt: new Date(), ...extra }] });
const tender = (tenant: Tenant, key: string) => makeTender({ companyId: tenant.companyId, createdBy: tenant.admin.id, title: "26-20482", sourceType: "pdf_text", original: { storageKey: key, fileName: "26-20482 Etanchéité.pdf", mimeType: "application/pdf", sizeBytes: PDF.length, sha256: sha(PDF) } } as never);
const check = async (user: SessionUser) => (await (await as(user, () => checkRoute())).json()) as { total: number; missing: Array<{ id: string; module: string; fileName: string }> };

async function restore(user: SessionUser, body: Buffer, fileName: string, confirmIds?: string[], staged?: string) {
  let storageKey = staged;
  if (!storageKey) {
    const signed = await (await as(user, () => uploadUrlRoute(request("/x", "POST", { fileName, mimeType: "application/pdf", size: body.length })))).json();
    storageKey = signed.item.storageKey as string;
    await put(storageKey, body);
  }
  const response = await as(user, () => restoreRoute(request("/x", "POST", { storageKey, fileName, ...(confirmIds ? { confirmIds } : {}) })));
  return { status: response.status, body: await response.json(), storageKey };
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "files-test-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  await rm(storageDir, { recursive: true, force: true });
  if (previousDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = previousDir;
});
beforeEach(async () => {
  await clearDb();
  browser.headers = null;
  A = await seedTenant("Alpha files");
  B = await seedTenant("Beta files");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true, "featureFlags.businessCenter": true } });
});

describe("a missing file", () => {
  it("answers clearly: JSON to the application, a readable page in a browser tab, never a redirect or a 500", async () => {
    const doc = await document(A, keyIn(A, "documents", "plan.pdf"));
    const open = () => as(A.admin, () => downloadRoute(new NextRequest("http://localhost/x"), params({ id: String(doc._id), versionId: String(doc.versions[0]._id) })));
    const json = await open();
    expect(json.status).toBe(404);
    expect(await json.json()).toMatchObject({ success: false, code: "file_missing" });
    browser.headers = { "sec-fetch-dest": "document", "accept-language": "fr-LU,fr;q=0.9" };
    const page = await open();
    expect([page.status, page.headers.get("content-type")]).toEqual([404, "text/html; charset=utf-8"]);
    expect(await page.text()).toContain("Ce fichier n’est pas disponible");
    await put(doc.versions[0].storageKey, PDF);
    expect((await open()).status).toBe(302);
  });

  it("the four screens of the report: original, download, priced BOQ and line check", async () => {
    const row = await tender(A, keyIn(A, "tenders", "26-20482.pdf"));
    const id = String(row._id);
    for (const query of ["", "?download=1"]) {
      const response = await as(A.admin, () => originalRoute(new NextRequest(`http://localhost/x${query}`), params({ id })));
      expect([response.status, (await response.json()).code]).toEqual([404, "file_missing"]);
    }
    const priced = await as(A.admin, () => pricedRoute(new NextRequest("http://localhost/x", { method: "POST" }), params({ id })));
    expect(priced.status).toBeLessThan(500);
  });
});

describe("Settings → Files", () => {
  it("is for administrators, and covers the collections of every module that holds files", async () => {
    expect((await as(A.technician, () => checkRoute())).status).toBe(403);
    expect(FILE_COLLECTIONS.map((entry) => entry.modelName)).toEqual(expect.arrayContaining(["TenderDocument", "Document", "ProjectMedia", "ExpenseAttachment", "PurchaseOrder", "Amendment", "CompletionReport", "CompanyProfile", "Catalogue", "EmployeeDocument", "ClientAttachment", "TicketAttachment", "AbsenceRequest", "VehicleReception"]));
  });

  it("knows every « …Key » field of the data: a new one must be said to hold a file or not", () => {
    const NOT_FILES = /^(key|industryKey|planKey|suggestedPlanKey|moduleKey|departmentKey|plateKey|originKey|locationKey|sizeKey|valueKey|idempotencyKey|dedupeKey|systemKey|canonicalKey|clientKey|resourceKey|stepKey|categoryKey|fieldKey|templateKey|workflowKey|nameKey|labelKey|eventKey|periodKey|numberKey|priceKey|roleKey)$/;
    const unknown = new Set<string>();
    const walk = (schema: { eachPath: (run: (name: string, type: unknown) => void) => void }, model: string) =>
      schema.eachPath((name, type) => {
        const nested = (type as { schema?: Parameters<typeof walk>[0] }).schema;
        if (nested) return walk(nested, model);
        const last = name.split(".").pop() ?? "";
        if (/key$/i.test(last) && !FILE_FIELD.test(last) && !NOT_FILES.test(last)) unknown.add(`${model}.${name}`);
      });
    for (const entry of TENANT_COLLECTIONS) walk(entry.model.schema as never, entry.modelName);
    expect([...unknown]).toEqual([]);
  });

  it("puts one original back everywhere it is missing, by content, and removes the working copy", async () => {
    await tender(A, keyIn(A, "tenders", "one.pdf"));
    await tender(A, keyIn(A, "tenders", "two.pdf"));
    await document(A, keyIn(A, "documents", "plan.pdf"), { sha256: sha(PDF) });
    await document(B, keyIn(B, "documents", "plan.pdf"), { sha256: sha(PDF) });
    expect(await check(A.admin)).toMatchObject({ total: 3, missing: [{ module: "documents" }, { module: "tenders" }, { module: "tenders" }] });
    const result = await restore(A.admin, PDF, "renamed by the client.pdf");
    expect(result.body.item.restored).toHaveLength(3);
    expect((await check(A.admin)).missing).toEqual([]);
    expect(await getStorageDriver().exists(result.storageKey)).toBe(false);
    // The other company still misses its own file; the audit log says what was done.
    expect((await check(B.admin)).missing).toHaveLength(1);
    expect(await AuditLog.countDocuments({ companyId: String(A.companyId), action: "restored", fieldName: "files" })).toBe(1);
  });

  it("asks before using a file that only has the same name and size", async () => {
    await document(A, keyIn(A, "documents", "plan.pdf"));
    const first = await restore(A.admin, PDF, "Plan.pdf");
    expect(first.body.item).toMatchObject({ restored: [], likely: [{ module: "documents" }] });
    expect((await check(A.admin)).missing).toHaveLength(1);
    const second = await restore(A.admin, PDF, "Plan.pdf", [first.body.item.likely[0].id], first.storageKey);
    expect(second.body.item.restored).toHaveLength(1);
    expect((await check(A.admin)).missing).toEqual([]);
  });

  it("never replaces a file, keeps nothing unknown and refuses another company's upload", async () => {
    const key = keyIn(A, "documents", "plan.pdf");
    await document(A, key, { sha256: sha(PDF) });
    await put(key, Buffer.from("%PDF-1.4 already there"));
    const unknown = await restore(A.admin, PDF, "plan.pdf");
    expect(unknown.body.item).toEqual({ restored: [], likely: [] });
    expect(await getStorageDriver().exists(unknown.storageKey)).toBe(false);
    const foreign = keyIn(B, "restore", "x.pdf");
    await put(foreign, PDF);
    expect((await restore(A.admin, PDF, "x.pdf", undefined, foreign)).status).toBe(400);
    expect((await restore(A.admin, PDF, "x.pdf", undefined, key)).status).toBe(400);
  });

  it("the same tender imported again gives the older ones their original back", async () => {
    const lost = await tender(A, keyIn(A, "tenders", "lost.pdf"));
    const again = keyIn(A, "tenders", "again.pdf");
    await put(again, PDF);
    expect(await healTenderOriginals(A.companyId, sha(PDF), again)).toBe(1);
    expect(await healTenderOriginals(A.companyId, sha(PDF), again)).toBe(0);
    const row = await TenderDocument.findById(lost._id).lean<{ original: { storageKey: string } }>();
    expect(await getStorageDriver().exists(row!.original.storageKey)).toBe(true);
  });
});
