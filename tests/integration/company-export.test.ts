/**
 * M10/B4: per-company export (lib/exports/company-export.ts, lib/exports/company-export-queue.ts,
 * db/repository/company-exports.ts) on two companies (Alpha / Beta) built with tests/setup/factories.ts:
 * - Alpha's ZIP contains only Alpha's records: no Beta id (company, users, records) anywhere in any file;
 * - no secret field anywhere (every JSON key scanned: password / token / otp / hash / secret / session / push keys),
 *   and no secret VALUE (Alpha's bcrypt hash, token hashes, push keys) anywhere in the ZIP;
 * - counts match the database, per-collection SHA-256 match the data files, the record's checksum matches the ZIP;
 * - includeFiles adds Alpha's local-storage files (byte-identical) and never Beta's; a missing object is listed;
 * - lifecycle: request (queued, audited) → 409 while active → in-process job (M10-D5, no VALKEY_URL) → ready
 *   (size, counts, expiry + 7 days); list never carries storage keys; download URL (audited) only for THIS company;
 *   expired → list "expired" (persisted, ZIP deleted) and no download; failure → failed + i18n key (no stack);
 *   stale queued export no longer blocks.
 */
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { EJSON } from "bson";
import JSZip from "jszip";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import CompanyExport from "@/db/models/CompanyExport";
import PushSubscription from "@/db/models/PushSubscription";
import User from "@/db/models/User";
import { getCompanyExportDownloadUrl, listCompanyExports, requestCompanyExport } from "@/db/repository/company-exports";
import { buildCompanyExport, runCompanyExport } from "@/lib/exports/company-export";
import { scheduleCompanyExport, settleInlineCompanyExports } from "@/lib/exports/company-export-queue";
import { isSecretKey, sha256Hex } from "@/lib/exports/export-format";
import { COMPANY_COLLECTION, TENANT_COLLECTIONS } from "@/lib/exports/tenant-collections";
import {
  makeAdmin,
  makeClient,
  makeCompany,
  makeExpense,
  makeExpenseAttachment,
  makeNotification,
  makeProject,
  makeShareLink,
  makeUser,
  seedStorageKey,
  setCompanyOwner,
} from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { startMongo, stopMongo } from "@/tests/setup/mongo";

const ENV_KEYS = ["STORAGE_DRIVER", "LOCAL_STORAGE_DIR", "VALKEY_URL", "COMPANY_EXPORT_MODE"] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
let storageDir = "";

type World = {
  companyId: string;
  ids: string[];
  userId: string;
  fileKey: string;
  fileBody: Buffer;
  missingKey: string;
  secretValues: string[];
};

let alpha: World;
let beta: World;
let adminId = "";

function writeLocalObject(key: string, body: Buffer) {
  const target = path.join(storageDir, key);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, body);
}

async function makeWorld(label: string): Promise<World> {
  const company = await makeCompany({ name: `${label} Export SARL` });
  const companyId = String(company._id);
  const owner = await makeUser({ companyId, role: "administrator", name: `${label} Owner` });
  await setCompanyOwner(companyId, owner._id);
  const tech = await makeUser({ companyId, role: "technician", name: `${label} Tech` });
  // Secrets that must never leave the platform.
  const inviteHash = `invite-hash-${label}-${new mongoose.Types.ObjectId().toHexString()}`;
  const feedHash = `feed-hash-${label}-${new mongoose.Types.ObjectId().toHexString()}`;
  await User.updateOne({ _id: tech._id }, { $set: { invitationTokenHash: inviteHash, calendarFeedTokenHash: feedHash } });
  const stored = await User.collection.findOne({ _id: owner._id });
  const passwordHash = String(stored?.password);

  const client = await makeClient({ userId: owner._id, companyId, fullName: `${label} Client` });
  const project = await makeProject({ companyId, createdBy: owner._id, clientId: client._id, number: `PRJ-${label}-001` });
  const expense = await makeExpense({ companyId, userId: owner._id });
  const fileKey = seedStorageKey(companyId, "expenses", label.toLowerCase(), "receipt.pdf");
  const fileBody = Buffer.from(`%PDF-1.4 ${label} receipt ${companyId}`);
  writeLocalObject(fileKey, fileBody);
  const attachment = await makeExpenseAttachment({ companyId, expenseId: expense._id, uploadedBy: owner._id, storageKey: fileKey });
  const missingKey = seedStorageKey(companyId, "expenses", `${label.toLowerCase()}-missing`, "gone.pdf");
  const missing = await makeExpenseAttachment({ companyId, expenseId: expense._id, uploadedBy: owner._id, storageKey: missingKey });
  const notification = await makeNotification({ companyId, userId: owner._id, title: `${label} notification` });
  const share = await makeShareLink({
    companyId,
    createdBy: owner._id,
    resourceType: "quote_pdf",
    resourceId: new mongoose.Types.ObjectId(),
    token: `share-token-${label}`,
    expiresAt: new Date("2027-01-01T00:00:00.000Z"),
  });
  const shareRow = await mongoose.connection.collection("sharelinks").findOne({ _id: share._id });
  const p256dh = `p256dh-${label}-${new mongoose.Types.ObjectId().toHexString()}`;
  const auth = `auth-${label}-${new mongoose.Types.ObjectId().toHexString()}`;
  const endpoint = `https://push.example.test/${label}/${new mongoose.Types.ObjectId().toHexString()}`;
  const push = await PushSubscription.create({ companyId, userId: owner._id, endpoint, keys: { p256dh, auth } });

  return {
    companyId,
    userId: String(owner._id),
    ids: [companyId, owner._id, tech._id, client._id, project._id, expense._id, attachment._id, missing._id, notification._id, share._id, push._id].map(String),
    fileKey,
    fileBody,
    missingKey,
    secretValues: [passwordHash, inviteHash, feedHash, String(shareRow?.tokenHash), p256dh, auth, endpoint],
  };
}

async function unzip(buffer: Buffer): Promise<{ zip: JSZip; texts: Map<string, string> }> {
  const zip = await JSZip.loadAsync(buffer);
  const texts = new Map<string, string>();
  for (const [name, file] of Object.entries(zip.files)) {
    if (!file.dir && !name.startsWith("files/")) texts.set(name, await file.async("string"));
  }
  return { zip, texts };
}

function allKeys(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => allKeys(item, out));
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      out.add(key);
      allKeys(child, out);
    }
  }
  return out;
}

beforeAll(async () => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  storageDir = mkdtempSync(path.join(os.tmpdir(), "roby-company-export-"));
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_STORAGE_DIR = storageDir;
  delete process.env.VALKEY_URL;
  delete process.env.COMPANY_EXPORT_MODE;
  await startMongo();
  await Promise.all([CompanyExport.init(), AuditLog.init()]);
  const admin = await makeAdmin({ email: "export-admin@roby.test" });
  adminId = String(admin._id);
  alpha = await makeWorld("Alpha");
  beta = await makeWorld("Beta");
});

afterAll(async () => {
  await settleInlineCompanyExports();
  await stopMongo();
  rmSync(storageDir, { recursive: true, force: true });
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe("buildCompanyExport", () => {
  it("contains only Alpha's records: no Beta id anywhere, every companyId is Alpha's", async () => {
    const { zip } = await buildCompanyExport({ companyId: alpha.companyId, includeFiles: true });
    const { texts } = await unzip(zip);
    expect(texts.has("manifest.json")).toBe(true);
    expect(texts.has("README.txt")).toBe(true);
    const whole = [...texts.values()].join("\n");
    for (const id of beta.ids) expect(whole, `Beta id ${id} leaked`).not.toContain(id);
    expect(whole).not.toContain("Beta Client");
    for (const id of alpha.ids) expect(whole, `Alpha id ${id} missing`).toContain(id);

    for (const [name, text] of texts) {
      if (!name.startsWith("data/")) continue;
      const documents = EJSON.parse(text, { relaxed: false }) as Array<Record<string, unknown>>;
      for (const document of documents) {
        if (name === "data/companies.json") expect(String(document._id)).toBe(alpha.companyId);
        else expect(String(document.companyId), `${name} ${String(document._id)}`).toBe(alpha.companyId);
      }
      // Sorted by _id.
      const ids = documents.map((document) => String(document._id));
      expect(ids).toEqual([...ids].sort());
    }
    // Every file in the ZIP is Alpha's; Beta's object is never streamed.
    const fileNames = Object.keys((await JSZip.loadAsync(zip)).files).filter((name) => name.startsWith("files/") && !name.endsWith("/"));
    for (const name of fileNames) expect(name.startsWith(`files/companies/${alpha.companyId}/`)).toBe(true);
  });

  it("never exports a secret field (every JSON key scanned) nor a secret value", async () => {
    const { zip } = await buildCompanyExport({ companyId: alpha.companyId, includeFiles: false });
    const { texts } = await unzip(zip);
    for (const [name, text] of texts) {
      if (!name.endsWith(".json")) continue;
      const keys = allKeys(JSON.parse(text));
      for (const key of keys) {
        expect(isSecretKey(key), `${name}: secret key "${key}"`).toBe(false);
        expect(/password|token|otp|secret|session|hash$/i.test(key), `${name}: "${key}"`).toBe(false);
      }
    }
    const pushText = texts.get("data/pushsubscriptions.json") ?? "";
    const pushDocs = JSON.parse(pushText) as Array<Record<string, unknown>>;
    expect(pushDocs).toHaveLength(1);
    expect(pushDocs[0]).not.toHaveProperty("endpoint");
    expect(pushDocs[0]).not.toHaveProperty("keys");
    const users = JSON.parse(texts.get("data/users.json") ?? "[]") as Array<Record<string, unknown>>;
    expect(users).toHaveLength(2);
    for (const user of users) {
      expect(user).not.toHaveProperty("password");
      expect(user).toHaveProperty("email");
    }
    const whole = [...texts.values()].join("\n");
    for (const secret of alpha.secretValues) expect(whole, "secret value leaked").not.toContain(secret);
  });

  it("counts match the database and the per-collection checksums match the data files", async () => {
    const { zip, manifest, counts } = await buildCompanyExport({ companyId: alpha.companyId, includeFiles: false });
    const { texts } = await unzip(zip);
    const fileManifest = JSON.parse(texts.get("manifest.json") ?? "{}");
    expect(fileManifest).toEqual(JSON.parse(JSON.stringify(manifest)));
    expect(manifest.schemaVersion).toBe("roby-export-v1");
    expect(manifest.appVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(manifest.collections).toHaveLength(TENANT_COLLECTIONS.length + 1);

    const companyObjectId = new mongoose.Types.ObjectId(alpha.companyId);
    for (const entry of [...TENANT_COLLECTIONS, COMPANY_COLLECTION]) {
      const name = entry.model.collection.collectionName;
      const filter = entry === COMPANY_COLLECTION ? { _id: companyObjectId } : { companyId: companyObjectId };
      const inDb = await entry.model.collection.countDocuments(filter);
      expect(counts[name], name).toBe(inDb);
      const text = texts.get(`data/${name}.json`);
      expect(text, name).toBeDefined();
      expect((JSON.parse(text as string) as unknown[]).length, name).toBe(inDb);
      expect(manifest.checksums[name], name).toBe(sha256Hex(text as string));
    }
    expect(counts.users).toBe(2);
    expect(counts.companies).toBe(1);
    expect(counts.clients).toBe(1);
    expect(counts.expenseattachments).toBe(2);
  });

  it("includeFiles adds the company's local-storage files byte for byte and lists missing objects", async () => {
    const withFiles = await buildCompanyExport({ companyId: alpha.companyId, includeFiles: true });
    const zip = await JSZip.loadAsync(withFiles.zip);
    const entry = zip.file(`files/${alpha.fileKey}`);
    expect(entry).not.toBeNull();
    expect(Buffer.compare(await (entry as JSZip.JSZipObject).async("nodebuffer"), alpha.fileBody)).toBe(0);
    expect(zip.file(`files/${beta.fileKey}`)).toBeNull();
    expect(withFiles.manifest.files).toEqual({ included: true, count: 1, totalBytes: alpha.fileBody.length, missing: [alpha.missingKey] });

    const withoutFiles = await buildCompanyExport({ companyId: alpha.companyId, includeFiles: false });
    const names = Object.keys((await JSZip.loadAsync(withoutFiles.zip)).files);
    expect(names.some((name) => name.startsWith("files/"))).toBe(false);
    expect(withoutFiles.manifest.files.included).toBe(false);
  });
});

describe("export lifecycle (repository + in-process job, M10-D5)", () => {
  let exportId = "";

  it("request → queued + audit; a second request while active → 409; unknown company → 404", async () => {
    const result = await requestCompanyExport({ companyId: alpha.companyId, includeFiles: true, adminId, ipAddress: "203.0.113.5" });
    expect(result.ok).toBe(true);
    exportId = result.ok ? result.exportId : "";
    const row = await CompanyExport.findOne({ _id: exportId, companyId: alpha.companyId }).lean<{ status: string; includeFiles: boolean } | null>();
    expect(row).toMatchObject({ status: "queued", includeFiles: true });
    const audit = await AuditLog.findOne({ companyId: alpha.companyId, action: "company_export.requested", entityId: exportId }).lean<Record<string, unknown> | null>();
    expect(audit).toMatchObject({ entityType: "companyExport", ipAddress: "203.0.113.5" });
    expect(String(audit?.performedBy)).toBe(adminId);

    const again = await requestCompanyExport({ companyId: alpha.companyId, includeFiles: false, adminId });
    expect(again).toEqual({ ok: false, status: 409, message: "__i18n__:adminCompanyExport.errors.alreadyRunning" });
    const unknown = await requestCompanyExport({ companyId: new mongoose.Types.ObjectId().toHexString(), includeFiles: false, adminId });
    expect(unknown).toMatchObject({ ok: false, status: 404 });
  });

  it("runs in-process without a queue and reaches ready (size, counts, checksum of the stored ZIP, +7 days)", async () => {
    const before = Date.now();
    expect(await scheduleCompanyExport({ exportId, companyId: alpha.companyId })).toBe("inline");
    await settleInlineCompanyExports();
    const row = await CompanyExport.findOne({ _id: exportId, companyId: alpha.companyId }).lean<Record<string, unknown> | null>();
    expect(row?.status).toBe("ready");
    const storageKey = String(row?.storageKey);
    expect(storageKey).toMatch(new RegExp(`^companies/${alpha.companyId}/exports/[0-9a-f-]{36}\\.zip$`));
    const stored = readFileSync(path.join(storageDir, storageKey));
    expect(row?.sizeBytes).toBe(stored.length);
    expect(row?.checksumSha256).toBe(sha256Hex(stored));
    expect((row?.counts as Record<string, number>).users).toBe(2);
    const expiresAt = new Date(row?.expiresAt as Date).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 7 * 86_400_000 - 1000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 7 * 86_400_000 + 1000);
    // The stored ZIP is a complete export with files.
    const zip = await JSZip.loadAsync(stored);
    expect(zip.file(`files/${alpha.fileKey}`)).not.toBeNull();
    // A duplicate job does nothing.
    expect(await runCompanyExport({ exportId, companyId: alpha.companyId })).toBe("skipped");
  });

  it("lists the latest exports without storage keys; Beta's list does not show Alpha's export", async () => {
    const items = await listCompanyExports(alpha.companyId);
    expect(items).not.toBeNull();
    const item = (items ?? []).find((candidate) => candidate.id === exportId);
    expect(item).toMatchObject({ status: "ready", includeFiles: true, requestedBy: { id: adminId, name: "Super Admin" } });
    expect(item?.totalDocuments).toBeGreaterThan(5);
    expect(JSON.stringify(items)).not.toContain("companies/");
    expect(JSON.stringify(items)).not.toContain("storageKey");
    expect(await listCompanyExports(beta.companyId)).toEqual([]);
    expect(await listCompanyExports(new mongoose.Types.ObjectId().toHexString())).toBeNull();
  });

  it("download: presigned URL for this company only (audited); another company's URL → null", async () => {
    const url = await getCompanyExportDownloadUrl({ companyId: alpha.companyId, exportId, adminId, ipAddress: "203.0.113.6" });
    expect(url).toContain("/api/__test__/storage/companies/");
    expect(url).toMatch(/[?&]sig=/);
    const audit = await AuditLog.countDocuments({ companyId: alpha.companyId, action: "company_export.downloaded", entityId: exportId });
    expect(audit).toBe(1);
    expect(await getCompanyExportDownloadUrl({ companyId: beta.companyId, exportId, adminId })).toBeNull();
    expect(await getCompanyExportDownloadUrl({ companyId: alpha.companyId, exportId: new mongoose.Types.ObjectId().toHexString(), adminId })).toBeNull();
    expect(await AuditLog.countDocuments({ action: "company_export.downloaded" })).toBe(1);
  });

  it("expiry: after 7 days the export reads (and is stored) as expired, its ZIP is deleted, no download", async () => {
    const row = await CompanyExport.findOne({ _id: exportId, companyId: alpha.companyId }).lean<{ storageKey: string; expiresAt: Date } | null>();
    const storagePath = path.join(storageDir, String(row?.storageKey));
    expect(existsSync(storagePath)).toBe(true);
    const later = new Date(new Date(row?.expiresAt as Date).getTime() + 1000);
    expect(await getCompanyExportDownloadUrl({ companyId: alpha.companyId, exportId, adminId, now: later })).toBeNull();
    const items = await listCompanyExports(alpha.companyId, later);
    expect(items?.find((item) => item.id === exportId)?.status).toBe("expired");
    const stored = await CompanyExport.findOne({ _id: exportId, companyId: alpha.companyId }).lean<{ status: string; storageKey: string | null } | null>();
    expect(stored).toMatchObject({ status: "expired", storageKey: null });
    expect(existsSync(storagePath)).toBe(false);
  });

  it("a failing build stores failed + an i18n key (no stack) and frees the company for a new export", async () => {
    const result = await requestCompanyExport({ companyId: beta.companyId, includeFiles: false, adminId });
    expect(result.ok).toBe(true);
    const failingId = result.ok ? result.exportId : "";
    // A file where the storage root should be: the upload (mkdir) fails.
    const blocker = path.join(storageDir, "blocker-file");
    writeFileSync(blocker, "x");
    process.env.LOCAL_STORAGE_DIR = blocker;
    try {
      expect(await runCompanyExport({ exportId: failingId, companyId: beta.companyId })).toBe("failed");
    } finally {
      process.env.LOCAL_STORAGE_DIR = storageDir;
    }
    const items = await listCompanyExports(beta.companyId);
    const failed = items?.find((item) => item.id === failingId);
    expect(failed).toMatchObject({ status: "failed", error: "__i18n__:adminCompanyExport.errors.buildFailed" });
    expect(JSON.stringify(failed)).not.toMatch(/Error:|\n\s+at /);
    expect((await requestCompanyExport({ companyId: beta.companyId, includeFiles: false, adminId })).ok).toBe(true);
    await CompanyExport.deleteMany({ companyId: beta.companyId, status: "queued" });
  });

  it("a stale queued export (worker died) no longer blocks: it is marked failed (stale)", async () => {
    const stale = await CompanyExport.create({
      companyId: beta.companyId,
      requestedByAdminId: adminId,
      status: "queued",
      includeFiles: false,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await CompanyExport.collection.updateOne({ _id: stale._id }, { $set: { createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000) } });
    const result = await requestCompanyExport({ companyId: beta.companyId, includeFiles: false, adminId });
    expect(result.ok).toBe(true);
    const row = await CompanyExport.findOne({ _id: stale._id, companyId: beta.companyId }).lean<{ status: string; error: string } | null>();
    expect(row).toMatchObject({ status: "failed", error: "__i18n__:adminCompanyExport.errors.stale" });
  });

  it("lists use the { companyId, createdAt } index and keep at most 20 rows", async () => {
    const declared = await CompanyExport.collection.indexes();
    expect(declared.some((index) => JSON.stringify(index.key) === JSON.stringify({ companyId: 1, createdAt: -1 }))).toBe(true);
    const many = Array.from({ length: 22 }, (_, index) => ({
      companyId: new mongoose.Types.ObjectId(alpha.companyId),
      requestedByAdminId: new mongoose.Types.ObjectId(adminId),
      status: "failed",
      includeFiles: false,
      expiresAt: new Date(Date.now() + 86_400_000),
      createdAt: new Date(Date.now() - (index + 10) * 60_000),
      updatedAt: new Date(),
    }));
    await CompanyExport.collection.insertMany(many);
    const items = await listCompanyExports(alpha.companyId);
    expect(items).toHaveLength(20);
    const { indexes, stages } = await expectIndexUsed(CompanyExport, { companyId: new mongoose.Types.ObjectId(alpha.companyId) }, { createdAt: -1 }, 20);
    expect(indexes).toEqual(["companyId_1_createdAt_-1"]);
    expect(stages).not.toContain("SORT");
  });
});
