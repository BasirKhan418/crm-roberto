/**
 * M04/B2: tender repository (company scoping, duplicate upload warning, soft delete rules, retry) and the
 * extraction job runner (status transitions, snapshot, stats, the 5,000-row limit, user-safe errors). The
 * pipeline is mocked here; the engines are tested in B3/B4.
 */
import { createHash } from "crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import TenderDocument from "@/db/models/TenderDocument";
import {
  createTender,
  getTender,
  getTenderStatus,
  listTenders,
  requeueFailedTender,
  softDeleteTender,
  type TenderRowRecord,
} from "@/db/repository/tender";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { makeClient, makeProject } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import { tenderListQuerySchema } from "@/validators/tender.schema";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const pipeline = vi.hoisted(() => ({ rows: [] as unknown[], error: null as Error | null }));
vi.mock("@/lib/tenders/pipeline", () => ({
  runTenderPipeline: async (input: { onProgress?: (value: number) => Promise<void> | void }) => {
    await input.onProgress?.(50);
    if (pipeline.error) throw pipeline.error;
    return { rows: pipeline.rows, method: ["mock"], columnMap: null, removedHeaders: [], ocrMeanConfidence: null, aiModel: null };
  },
}));

let A: Tenant;
let B: Tenant;
const ORIGINAL_DRIVER = process.env.STORAGE_DRIVER;

function row(index: number, kind: TenderRowRecord["kind"] = "item"): TenderRowRecord {
  return {
    rowId: `r${index}`,
    order: index,
    originalOrder: index,
    kind,
    number: kind === "note" ? null : String(index + 1),
    level: 0,
    parentRowId: null,
    description: `Line ${index + 1}`,
    unit: kind === "item" ? "u" : null,
    unitNormalized: kind === "item" ? "u" : null,
    quantity: kind === "item" ? 1 : null,
    unitPriceExcludingTax: null,
    vatRate: null,
    sourceRef: { line: index + 1 },
    confidence: 1,
    issues: index === 1 ? ["unit_unknown"] : [],
    editedByUser: false,
    hidden: false,
  };
}

async function storeOriginal(tenant: Tenant, content = "N°;Désignation;Unité;Quantité\n1;Item;u;1\n") {
  const body = Buffer.from(content, "utf8");
  const storageKey = buildCompanyStorageKey({ companyId: tenant.companyId, area: "tenders", fileName: "dpgf.csv" });
  await getStorageDriver().putObject({ key: storageKey, body, contentType: "text/csv" });
  return { storageKey, fileName: "dpgf.csv", mimeType: "text/csv", sizeBytes: body.length, sha256: createHash("sha256").update(body).digest("hex"), pageCount: null };
}

async function newTender(tenant: Tenant, extra: { title?: string; clientId?: string | null; projectId?: string | null; content?: string } = {}) {
  const result = await createTender({
    companyId: tenant.companyId,
    scope: tenant.scope,
    createdBy: tenant.admin.id,
    title: extra.title ?? "DPGF",
    clientId: extra.clientId,
    projectId: extra.projectId,
    original: await storeOriginal(tenant, extra.content),
    sourceType: "csv",
  });
  if (!result.success) throw new Error(result.message);
  return result.data;
}

beforeAll(async () => {
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_STORAGE_DIR = `${process.cwd()}/.local-storage/test-tenders`;
  await startMongo();
});
afterAll(async () => {
  process.env.STORAGE_DRIVER = ORIGINAL_DRIVER;
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  pipeline.rows = [];
  pipeline.error = null;
  A = await seedTenant("Alpha Tenders");
  B = await seedTenant("Beta Tenders");
});

describe("tender repository", () => {
  it("creates a queued tender with an audit entry and reads it back only within its company", async () => {
    const { tender, duplicateOf } = await newTender(A, { title: "Lot 02 Gros oeuvre" });
    expect(tender.status).toBe("queued");
    expect(duplicateOf).toBeNull();
    expect(await getTender({ companyId: A.companyId, id: String(tender._id) })).toMatchObject({ title: "Lot 02 Gros oeuvre" });
    expect(await getTender({ companyId: B.companyId, id: String(tender._id) })).toBeNull();
    expect(await getTender({ companyId: A.companyId, id: "not-an-id" })).toBeNull();
    expect(await getTenderStatus({ companyId: B.companyId, id: String(tender._id) })).toBeNull();
    expect(await AuditLog.countDocuments({ entityType: "tender", entityId: String(tender._id), action: "created", companyId: A.companyId })).toBe(1);
  });

  it("warns about a duplicate upload (same sha256 in the same company only)", async () => {
    const first = await newTender(A);
    const second = await newTender(A);
    expect(second.duplicateOf).toBe(String(first.tender._id));
    const other = await newTender(B);
    expect(other.duplicateOf).toBeNull();
  });

  it("refuses a client or a project of another company, and a client that is not the project's", async () => {
    const foreignClient = await makeClient({ userId: B.admin.id, companyId: B.companyId });
    const original = await storeOriginal(A);
    const base = { companyId: A.companyId, scope: A.scope, createdBy: A.admin.id, title: "x", original, sourceType: "csv" as const };
    expect(await createTender({ ...base, clientId: String(foreignClient._id) })).toMatchObject({ success: false, status: 400, field: "clientId" });

    const ownClient = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const otherClient = await makeClient({ userId: A.admin.id, companyId: A.companyId });
    const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: ownClient._id, name: "Site", number: "PRJ-2026-001" });
    const foreignProject = await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: foreignClient._id, name: "Other", number: "PRJ-2026-001" });
    expect(await createTender({ ...base, projectId: String(foreignProject._id) })).toMatchObject({ success: false, status: 400, field: "projectId" });
    expect(await createTender({ ...base, projectId: String(project._id), clientId: String(otherClient._id) })).toMatchObject({ success: false, status: 400, field: "clientId" });

    const linked = await createTender({ ...base, projectId: String(project._id) });
    expect(linked.success && String(linked.data.tender.clientId)).toBe(String(ownClient._id));
  });

  it("lists the company's tenders newest first with filters, search and pagination (no rows, no storage key)", async () => {
    const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Client Chantier" });
    await newTender(A, { title: "Alpha one" });
    await newTender(A, { title: "Alpha two", clientId: String(client._id) });
    await newTender(B, { title: "Beta one" });

    const query = (input: Record<string, unknown>) => tenderListQuerySchema.parse(input);
    const all = await listTenders({ companyId: A.companyId, query: query({}) });
    expect(all.items.map((item) => item.title)).toEqual(["Alpha two", "Alpha one"]);
    expect(all.pagination).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(all.items[0]).not.toHaveProperty("rows");
    expect((all.items[0].original as Record<string, unknown>).storageKey).toBeUndefined();
    expect(all.items[0].client).toEqual({ _id: String(client._id), name: "Client Chantier" });

    expect((await listTenders({ companyId: A.companyId, query: query({ clientId: String(client._id) }) })).items).toHaveLength(1);
    expect((await listTenders({ companyId: A.companyId, query: query({ search: "ONE" }) })).items.map((item) => item.title)).toEqual(["Alpha one"]);
    expect((await listTenders({ companyId: A.companyId, query: query({ search: ".*" }) })).items).toHaveLength(0);
    expect((await listTenders({ companyId: A.companyId, query: query({ status: "review" }) })).items).toHaveLength(0);
    const page2 = await listTenders({ companyId: A.companyId, query: query({ page: 2, limit: 1 }) });
    expect(page2.items.map((item) => item.title)).toEqual(["Alpha one"]);
    expect((await listTenders({ companyId: A.companyId, query: query({ page: 9 }) })).items).toEqual([]);
  });

  it("soft deletes a tender (other company → 404, validated → 409) and keeps the original file", async () => {
    const { tender } = await newTender(A);
    const id = String(tender._id);
    expect(await softDeleteTender({ companyId: B.companyId, id, userId: B.admin.id })).toMatchObject({ success: false, status: 404 });
    await TenderDocument.updateOne({ _id: tender._id }, { $set: { status: "validated" } });
    expect(await softDeleteTender({ companyId: A.companyId, id, userId: A.admin.id })).toMatchObject({ success: false, status: 409 });
    await TenderDocument.updateOne({ _id: tender._id }, { $set: { status: "review" } });
    expect(await softDeleteTender({ companyId: A.companyId, id, userId: A.admin.id })).toMatchObject({ success: true });
    expect(await getTender({ companyId: A.companyId, id })).toBeNull();
    await expect(getStorageDriver().getObjectStream(tender.original.storageKey)).resolves.toBeTruthy();
  });

  it("requeues only a failed tender", async () => {
    const { tender } = await newTender(A);
    const id = String(tender._id);
    expect(await requeueFailedTender({ companyId: A.companyId, id, userId: A.admin.id })).toMatchObject({ success: false, status: 409 });
    await TenderDocument.updateOne({ _id: tender._id }, { $set: { status: "failed", "extraction.error": "x" } });
    expect(await requeueFailedTender({ companyId: B.companyId, id, userId: B.admin.id })).toMatchObject({ success: false, status: 404 });
    const again = await requeueFailedTender({ companyId: A.companyId, id, userId: A.admin.id });
    expect(again.success && again.data.status).toBe("queued");
    expect(again.success && again.data.extraction.error).toBeNull();
  });
});

describe("extraction job runner", () => {
  async function run(tenderId: string, companyId = A.companyId) {
    const { processTenderExtraction } = await import("@/lib/tenders/process");
    return processTenderExtraction({ companyId: String(companyId), tenderId });
  }

  it("moves a queued tender to review with rows, an immutable snapshot, stats and progress 100", async () => {
    pipeline.rows = [row(0, "section"), row(1), row(2), row(3, "note")];
    const { tender } = await newTender(A);
    const progress: number[] = [];
    const { processTenderExtraction } = await import("@/lib/tenders/process");
    const result = await processTenderExtraction({ companyId: String(A.companyId), tenderId: String(tender._id), onProgress: (value) => void progress.push(value) });
    expect(result).toMatchObject({ status: "review", rowCount: 4 });
    expect(progress).toEqual([50]);
    const stored = await getTender({ companyId: A.companyId, id: String(tender._id), withSnapshot: true });
    expect(stored!.status).toBe("review");
    expect(stored!.rows.map((r) => r.rowId)).toEqual(["r0", "r1", "r2", "r3"]);
    expect(stored!.rowsOriginal!.map((r) => r.rowId)).toEqual(["r0", "r1", "r2", "r3"]);
    expect(stored!.stats).toEqual({ rowCount: 4, itemCount: 2, sectionCount: 1, issueCount: 1 });
    expect(stored!.extraction).toMatchObject({ progress: 100, attempts: 1, method: ["mock"], error: null });
    expect(await getTender({ companyId: A.companyId, id: String(tender._id) })).not.toHaveProperty("rowsOriginal");
  });

  it("refuses more than 5,000 rows with a clear, user-safe error", async () => {
    pipeline.rows = Array.from({ length: 5001 }, (_unused, index) => row(index));
    const { tender } = await newTender(A);
    expect(await run(String(tender._id))).toMatchObject({ status: "failed", error: "__i18n__:tenders.errors.too_many_rows" });
    const status = await getTenderStatus({ companyId: A.companyId, id: String(tender._id) });
    expect(status).toMatchObject({ status: "failed", error: "__i18n__:tenders.errors.too_many_rows" });
  });

  it("accepts exactly 5,000 rows", async () => {
    pipeline.rows = Array.from({ length: 5000 }, (_unused, index) => row(index));
    const { tender } = await newTender(A);
    expect(await run(String(tender._id))).toMatchObject({ status: "review", rowCount: 5000 });
  });

  it("stores a user-safe error, never the library message, when the pipeline throws", async () => {
    pipeline.error = new Error("TypeError: secret internal path /var/x");
    const { tender } = await newTender(A);
    const result = await run(String(tender._id));
    expect(result.error).toBe("__i18n__:tenders.errors.extraction_failed");
    const stored = await TenderDocument.findOne({ _id: tender._id, companyId: A.companyId }).lean<{ extraction: { error: string } }>();
    expect(stored!.extraction.error).not.toMatch(/secret/);
  });

  it("fails with original_missing when the stored object is gone, and skips another company's or a finished tender", async () => {
    const { tender } = await newTender(A);
    await getStorageDriver().deleteObject(tender.original.storageKey);
    expect(await run(String(tender._id))).toMatchObject({ status: "failed", error: "__i18n__:tenders.errors.original_missing" });

    const second = await newTender(A, { content: "other" });
    expect(await run(String(second.tender._id), B.companyId)).toMatchObject({ status: "skipped" });
    await TenderDocument.updateOne({ _id: second.tender._id }, { $set: { status: "review" } });
    expect(await run(String(second.tender._id))).toMatchObject({ status: "skipped" });
    expect(mongoose.isValidObjectId(String(second.tender._id))).toBe(true);
  });
});
