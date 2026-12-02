/**
 * M03/B4: documents through the real route handlers: upload URL (refs + limits), create v1 from a stored object
 * (sha256 + size computed server-side), append-only versions (concurrent append → one 409), foreign / missing / reused
 * storage keys, project visibility, legacy client attachments listed read-only, download 302 (≤ 300 s, audited),
 * rename + soft delete (audited), project summary counter, index usage.
 */
import { createHash } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import DocumentModel from "@/db/models/Document";
import { GET as listRoute, POST as createRoute } from "@/app/api/documents/route";
import { POST as uploadUrlRoute } from "@/app/api/documents/upload-url/route";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/documents/[id]/route";
import { POST as versionRoute } from "@/app/api/documents/[id]/versions/route";
import { GET as downloadRoute } from "@/app/api/documents/[id]/versions/[versionId]/download/route";
import { GET as summaryRoute } from "@/app/api/projects/[id]/summary/route";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { makeClient, makeClientAttachment, makeProject, makeSupplier } from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;
const ctx: Record<string, string> = {};

const pdf = (label: string) => Buffer.from(`%PDF-1.4\n% ${label}\n%%EOF\n`, "utf8");
const sha = (body: Buffer) => createHash("sha256").update(body).digest("hex");

/** Stores bytes under a fresh documents key of the tenant (what the browser PUT to the presigned URL does). */
async function upload(tenant: Tenant, fileName: string, body: Buffer): Promise<string> {
  const key = buildCompanyStorageKey({ companyId: tenant.companyId, area: "documents", fileName });
  await getStorageDriver().putObject({ key, body, contentType: "application/pdf" });
  return key;
}

const versionParams = (id: string, versionId: string) => ({ params: Promise.resolve({ id, versionId }) });

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { item?: Record<string, unknown>; items?: Array<Record<string, unknown>> };
}

async function createDoc(body: Record<string, unknown>) {
  return createRoute(request("http://localhost/api/documents", "POST", body));
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-docs-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Docs");
  B = await seedTenant("Beta Docs");
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Docs Client" });
  const otherClient = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Other Client" });
  const supplier = await makeSupplier({ userId: A.admin.id, companyId: A.companyId, fullName: "Docs Supplier" });
  const project = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-D-1", name: "Docs project" });
  const teamProject = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-D-2", teamUserIds: [A.technician.id] });
  const bClient = await makeClient({ userId: B.admin.id, companyId: B.companyId, fullName: "Beta Client" });
  const bProject = await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: bClient._id, number: "PRJ-B-1" });
  Object.assign(ctx, {
    client: String(client._id),
    otherClient: String(otherClient._id),
    supplier: String(supplier._id),
    project: String(project._id),
    teamProject: String(teamProject._id),
    bProject: String(bProject._id),
  });
  session.user = A.admin;
});

describe("POST /api/documents/upload-url", () => {
  it("returns a presigned PUT for a company documents key", async () => {
    const response = await uploadUrlRoute(request("http://localhost/api/documents/upload-url", "POST", { fileName: "Plan étage.pdf", mimeType: "application/pdf", size: 1200, projectId: ctx.project }));
    expect(response.status).toBe(200);
    const item = (await json(response)).item as { uploadUrl: string; storageKey: string; expiresIn: number };
    expect(item.storageKey).toMatch(new RegExp(`^companies/${String(A.companyId)}/documents/\\d{4}/\\d{2}/[0-9a-f-]{36}-plan-etage\\.pdf$`));
    expect(item.uploadUrl).toContain("/api/__test__/storage/");
    expect(item.expiresIn).toBeLessThanOrEqual(300);
  });

  it("rejects another company's project, a disallowed type and an oversized file", async () => {
    const base = { fileName: "a.pdf", mimeType: "application/pdf", size: 10 };
    const foreign = await uploadUrlRoute(request("http://localhost/api/documents/upload-url", "POST", { ...base, projectId: ctx.bProject }));
    expect(foreign.status).toBe(400);
    expect((await json(foreign)).fieldErrors).toHaveProperty("projectId");
    const exe = await uploadUrlRoute(request("http://localhost/api/documents/upload-url", "POST", { ...base, fileName: "a.exe", mimeType: "application/x-msdownload" }));
    expect((await json(exe)).fieldErrors).toHaveProperty("mimeType");
    const big = await uploadUrlRoute(request("http://localhost/api/documents/upload-url", "POST", { ...base, size: 26 * 1024 * 1024 }));
    expect((await json(big)).fieldErrors).toHaveProperty("size");
  });

  it("technician (documents:view only) gets 403", async () => {
    session.user = A.technician;
    const response = await uploadUrlRoute(request("http://localhost/api/documents/upload-url", "POST", { fileName: "a.pdf", mimeType: "application/pdf", size: 10 }));
    expect(response.status).toBe(403);
  });
});

describe("create + versions (append-only)", () => {
  it("creates version 1 with the real size and sha256, derives the client from the project, audits", async () => {
    const body = pdf("v1");
    const storageKey = await upload(A, "contract.pdf", body);
    const response = await createDoc({ storageKey, name: "Contract", category: "contract", projectId: ctx.project, note: "Signed copy", companyId: String(B.companyId), versions: [] });
    expect(response.status).toBe(201);
    const item = (await json(response)).item as Record<string, unknown> & { versions: Array<Record<string, unknown>> };
    expect(String(item.companyId)).toBe(String(A.companyId));
    expect(String(item.clientId)).toBe(ctx.client);
    expect(item.currentVersion).toBe(1);
    expect(item.versions).toHaveLength(1);
    expect(item.versions[0]).toMatchObject({ version: 1, fileName: "contract.pdf", mimeType: "application/pdf", size: body.length, sha256: sha(body), note: "Signed copy" });
    expect(item.versions[0]).not.toHaveProperty("storageKey");
    const stored = await DocumentModel.findOne({ _id: item._id }).lean<{ companyId: unknown }>();
    expect(String(stored?.companyId)).toBe(String(A.companyId));
    expect(await AuditLog.countDocuments({ entityType: "document", entityId: String(item._id), action: "created", companyId: A.companyId })).toBe(1);
  });

  it("appends version 2 without touching version 1, then refuses a reused storage key (409)", async () => {
    const v1Key = await upload(A, "plan.pdf", pdf("plan v1"));
    const created = (await json(await createDoc({ storageKey: v1Key, name: "Plan", category: "plan" }))).item as { _id: string };
    const v2Body = pdf("plan v2 with more bytes");
    const v2Key = await upload(A, "plan.pdf", v2Body);
    const response = await versionRoute(request(`http://localhost/api/documents/${created._id}/versions`, "POST", { storageKey: v2Key, note: "Updated" }), params(created._id));
    expect(response.status).toBe(201);
    const item = (await json(response)).item as { currentVersion: number; versions: Array<{ version: number; size: number; note: string | null }> };
    expect(item.currentVersion).toBe(2);
    expect(item.versions.map((version) => version.version)).toEqual([2, 1]);
    expect(item.versions[0]).toMatchObject({ size: v2Body.length, note: "Updated" });
    const raw = await DocumentModel.findOne({ _id: created._id }).lean<{ versions: Array<{ storageKey: string }> }>();
    expect(raw?.versions.map((version) => version.storageKey)).toEqual([v1Key, v2Key]);
    expect(await AuditLog.countDocuments({ entityType: "document", entityId: created._id, action: "version_added" })).toBe(1);

    const reused = await versionRoute(request(`http://localhost/api/documents/${created._id}/versions`, "POST", { storageKey: v1Key }), params(created._id));
    expect(reused.status).toBe(409);
  });

  it("two concurrent appends: exactly one wins, the other gets 409", async () => {
    const created = (await json(await createDoc({ storageKey: await upload(A, "r.pdf", pdf("r1")), name: "Race" }))).item as { _id: string };
    const keys = await Promise.all([upload(A, "r.pdf", pdf("r2a")), upload(A, "r.pdf", pdf("r2b"))]);
    // Make the race deterministic (user-approved edit, M05 Phase E): both appends must have read the document before
    // either writes (a barrier on the optimistic write). Without it, CI sometimes ran the two requests one after the
    // other and both legitimately succeeded (versions 2 and 3), failing main (run 46915478810). Assertions unchanged.
    const original = DocumentModel.findOneAndUpdate.bind(DocumentModel);
    let arrived = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((resolve) => (release = resolve));
    const barrier = vi.spyOn(DocumentModel, "findOneAndUpdate").mockImplementation(((...args: Parameters<typeof original>) => {
      arrived += 1;
      if (arrived === 2) release();
      return { lean: () => bothRead.then(() => original(...args).lean()) };
    }) as never);
    let statuses: number[];
    try {
      statuses = (
        await Promise.all(keys.map((storageKey) => versionRoute(request(`http://localhost/api/documents/${created._id}/versions`, "POST", { storageKey }), params(created._id))))
      ).map((response) => response.status);
    } finally {
      barrier.mockRestore();
    }
    expect(arrived).toBe(2);
    expect(statuses.sort()).toEqual([201, 409]);
    const raw = await DocumentModel.findOne({ _id: created._id }).lean<{ versions: unknown[]; currentVersion: number }>();
    expect(raw?.versions).toHaveLength(2);
    expect(raw?.currentVersion).toBe(2);
  });

  it("rejects another company's storage key prefix, a missing object and a client that is not the project's", async () => {
    const foreignKey = await upload(B, "secret.pdf", pdf("beta"));
    const foreign = await createDoc({ storageKey: foreignKey, name: "Stolen" });
    expect(foreign.status).toBe(400);
    expect((await json(foreign)).fieldErrors).toHaveProperty("storageKey");
    const traversal = await createDoc({ storageKey: `companies/${String(A.companyId)}/documents/../../${String(B.companyId)}/documents/x.pdf`, name: "Traversal" });
    expect(traversal.status).toBe(400);
    const missing = await createDoc({ storageKey: buildCompanyStorageKey({ companyId: A.companyId, area: "documents", fileName: "ghost.pdf" }), name: "Ghost" });
    expect(missing.status).toBe(400);
    expect((await json(missing)).fieldErrors).toHaveProperty("storageKey");
    const mismatch = await createDoc({ storageKey: await upload(A, "m.pdf", pdf("m")), name: "Mismatch", projectId: ctx.project, clientId: ctx.otherClient });
    expect(mismatch.status).toBe(400);
    expect((await json(mismatch)).fieldErrors).toHaveProperty("clientId");
    expect(await DocumentModel.countDocuments({})).toBe(0);
  });
});

describe("list, visibility, legacy attachments", () => {
  it("lists documents and legacy client attachments (read-only) for an administrator; technician sees neither the attachments nor invisible project documents", async () => {
    await createDoc({ storageKey: await upload(A, "general.pdf", pdf("g")), name: "General rules" });
    const inProject = (await json(await createDoc({ storageKey: await upload(A, "p.pdf", pdf("p")), name: "Hidden project doc", projectId: ctx.project }))).item as { _id: string };
    await createDoc({ storageKey: await upload(A, "t.pdf", pdf("t")), name: "Team project doc", projectId: ctx.teamProject, supplierId: ctx.supplier });
    await makeClientAttachment({ companyId: A.companyId, userId: A.admin.id, clientId: ctx.client, fileName: "legacy-scan.pdf", s3Key: "companies/x/client-attachments/a.pdf" });

    const admin = await json(await listRoute(request("http://localhost/api/documents")));
    const names = (admin.items ?? []).map((item) => item.name);
    expect(names).toEqual(expect.arrayContaining(["General rules", "Hidden project doc", "Team project doc", "legacy-scan.pdf"]));
    const legacy = admin.items!.find((item) => item.name === "legacy-scan.pdf")!;
    expect(legacy).toMatchObject({ source: "client_attachment", readOnly: true, category: "other" });
    expect(String(legacy.downloadUrl)).toMatch(/^\/api\/clients\/[a-f0-9]{24}\/attachments\/[a-f0-9]{24}\/file$/);
    expect(admin.pagination).toMatchObject({ page: 1, limit: 20, total: 4 });

    const byProject = await json(await listRoute(request(`http://localhost/api/documents?projectId=${ctx.teamProject}`)));
    expect(byProject.items!.map((item) => item.name)).toEqual(["Team project doc"]);
    const byCategory = await json(await listRoute(request("http://localhost/api/documents?category=other&search=rules")));
    expect(byCategory.items!.map((item) => item.name)).toEqual(["General rules"]);

    session.user = A.technician;
    const technician = await json(await listRoute(request("http://localhost/api/documents")));
    expect(technician.items!.map((item) => item.name).sort()).toEqual(["General rules", "Team project doc"]);
    expect((await getRoute(request(`http://localhost/api/documents/${inProject._id}`), params(inProject._id))).status).toBe(404);
  });

  it("the documents list uses a companyId index", async () => {
    const result = await expectIndexUsed(DocumentModel, { companyId: A.companyId, deletedAt: null }, { updatedAt: -1 });
    expect(result.indexes.join(",")).toMatch(/companyId/);
    await expectIndexUsed(DocumentModel, { companyId: A.companyId, projectId: new mongoose.Types.ObjectId(ctx.project), deletedAt: null }, { updatedAt: -1 });
  });
});

describe("detail, download, update, delete", () => {
  it("downloads a version through a ≤ 300 s presigned URL (audited); another company and unknown versions get 404", async () => {
    const created = (await json(await createDoc({ storageKey: await upload(A, "d.pdf", pdf("d1")), name: "Download me" }))).item as { _id: string };
    await versionRoute(request(`http://localhost/api/documents/${created._id}/versions`, "POST", { storageKey: await upload(A, "d.pdf", pdf("d2")) }), params(created._id));
    const detail = (await json(await getRoute(request(`http://localhost/api/documents/${created._id}`), params(created._id)))).item as {
      versions: Array<{ _id: string; version: number; uploadedByName: string; downloadUrl: string }>;
    };
    const v1 = detail.versions.find((version) => version.version === 1)!;
    expect(v1.uploadedByName).toBe(A.admin.name);
    expect(v1.downloadUrl).toBe(`/api/documents/${created._id}/versions/${v1._id}/download`);

    const before = Math.floor(Date.now() / 1000);
    const response = await downloadRoute(request(v1.downloadUrl), versionParams(created._id, v1._id));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!);
    expect(Number(location.searchParams.get("expires")) - before).toBeLessThanOrEqual(301);
    expect(await AuditLog.countDocuments({ entityType: "document", entityId: created._id, action: "downloaded" })).toBe(1);

    expect((await downloadRoute(request(v1.downloadUrl), versionParams(created._id, String(new mongoose.Types.ObjectId())))).status).toBe(404);
    session.user = B.admin;
    expect((await downloadRoute(request(v1.downloadUrl), versionParams(created._id, v1._id))).status).toBe(404);
    expect((await getRoute(request(`http://localhost/api/documents/${created._id}`), params(created._id))).status).toBe(404);
  });

  it("renames with an audited diff, then soft-deletes (download and detail 404, audited)", async () => {
    const created = (await json(await createDoc({ storageKey: await upload(A, "x.pdf", pdf("x")), name: "Old name" }))).item as { _id: string; versions: Array<{ _id: string }> };
    const patched = await patchRoute(request(`http://localhost/api/documents/${created._id}`, "PATCH", { name: "New name", category: "report", projectId: ctx.project }), params(created._id));
    expect(patched.status).toBe(200);
    expect((await json(patched)).item).toMatchObject({ name: "New name", category: "report", clientId: ctx.client });
    expect(await AuditLog.countDocuments({ entityType: "document", entityId: created._id, action: "updated", fieldName: "name" })).toBe(1);
    const foreignLink = await patchRoute(request(`http://localhost/api/documents/${created._id}`, "PATCH", { projectId: ctx.bProject }), params(created._id));
    expect(foreignLink.status).toBe(400);

    session.user = A.technician;
    expect((await deleteRoute(request(`http://localhost/api/documents/${created._id}`, "DELETE"), params(created._id))).status).toBe(403);
    session.user = A.admin;
    expect((await deleteRoute(request(`http://localhost/api/documents/${created._id}`, "DELETE"), params(created._id))).status).toBe(200);
    expect(await AuditLog.countDocuments({ entityType: "document", entityId: created._id, action: "deleted" })).toBe(1);
    expect((await getRoute(request(`http://localhost/api/documents/${created._id}`), params(created._id))).status).toBe(404);
    expect((await downloadRoute(request("x"), versionParams(created._id, created.versions[0]._id))).status).toBe(404);
  });

  it("the project summary counts documents plus linked legacy attachments", async () => {
    await createDoc({ storageKey: await upload(A, "s1.pdf", pdf("s1")), name: "S1", projectId: ctx.project });
    const deleted = (await json(await createDoc({ storageKey: await upload(A, "s2.pdf", pdf("s2")), name: "S2", projectId: ctx.project }))).item as { _id: string };
    await deleteRoute(request("x", "DELETE"), params(deleted._id));
    const attachment = await makeClientAttachment({ companyId: A.companyId, userId: A.admin.id, clientId: ctx.client, fileName: "linked.pdf", s3Key: "companies/x/client-attachments/l.pdf" });
    await mongoose.model("ClientAttachment").updateOne({ _id: attachment._id }, { $set: { projectId: new mongoose.Types.ObjectId(ctx.project) } });
    const summary = await json(await summaryRoute(request(`http://localhost/api/projects/${ctx.project}/summary`), params(ctx.project)));
    expect((summary.item as { counts: { documents: number } }).counts.documents).toBe(2);
  });
});

describe("security details", () => {
  it("never returns storage keys; mass-assigned companyId/createdBy/versions are ignored", async () => {
    const storageKey = await upload(A, "k.pdf", pdf("k"));
    const response = await createDoc({ storageKey, name: "Keys", companyId: String(B.companyId), createdBy: B.admin.id, currentVersion: 9, versions: [{ storageKey: "evil" }] });
    const text = JSON.stringify(await json(response));
    expect(text).not.toContain(storageKey);
    const raw = await DocumentModel.findOne({ name: "Keys" }).lean<{ companyId: unknown; createdBy: unknown; currentVersion: number; versions: unknown[] }>();
    expect(String(raw?.companyId)).toBe(String(A.companyId));
    expect(String(raw?.createdBy)).toBe(A.admin.id);
    expect(raw?.currentVersion).toBe(1);
    expect(raw?.versions).toHaveLength(1);
  });
});
