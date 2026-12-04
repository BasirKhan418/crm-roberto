/**
 * M10/B4: per-company data export (Super Admin, GDPR-style).
 *
 * buildCompanyExport({ companyId, includeFiles }) reads every document with companyId = X from every tenant collection
 * (lib/exports/tenant-collections.ts) plus the Company document, drops secrets (redactSecrets), and writes a ZIP:
 *   data/<collection>.json  canonical EJSON, sorted by _id
 *   manifest.json           counts, SHA-256 per data file, exportedAt, schemaVersion "roby-export-v1", app version
 *   README.txt              EN + FR
 *   files/<storage key>     (includeFiles) every companies/<companyId>/… object referenced by the records, streamed
 *                           from the storage driver; a missing object is listed in manifest.files.missing.
 *
 * runCompanyExport(exportId, companyId) is the job body (BullMQ worker or the in-process fallback, M10-D5): queued →
 * running → builds → uploads companies/<companyId>/exports/<uuid>.zip → ready (sizeBytes, counts, checksumSha256,
 * expiresAt now + 7 days); any error → failed with an i18n key (the real error goes to the server log only).
 * The whole ZIP is built in memory (fine for the pilot volumes; streaming to S3 multipart is a later optimisation).
 */
import { randomUUID } from "crypto";

import JSZip from "jszip";
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CompanyExport from "@/db/models/CompanyExport";
import {
  buildManifest,
  buildReadme,
  collectStorageKeys,
  exportExpiresAt,
  exportZipStorageKey,
  redactSecrets,
  serializeCollection,
  sha256Hex,
  type ExportManifest,
  type ExportManifestCollection,
} from "@/lib/exports/export-format";
import { COMPANY_COLLECTION, TENANT_COLLECTIONS, type TenantCollectionEntry } from "@/lib/exports/tenant-collections";
import { createI18nKey } from "@/lib/i18n/messages";
import { getStorageDriver } from "@/lib/storage/driver";
import packageJson from "@/package.json";

export const COMPANY_EXPORT_BUILD_FAILED = "adminCompanyExport.errors.buildFailed";

export type CompanyExportBuildResult = {
  zip: Buffer;
  manifest: ExportManifest;
  counts: Record<string, number>;
};

async function readCollection(entry: TenantCollectionEntry, filter: Record<string, unknown>): Promise<unknown[]> {
  // Raw driver documents (exact stored BSON types, every field incl. select:false ones), then redacted.
  const documents = await entry.model.collection.find(filter).sort({ _id: 1 }).toArray();
  return documents.map((document) => redactSecrets(document, entry.omitFields ?? []));
}

export async function buildCompanyExport(params: { companyId: string; includeFiles: boolean; now?: Date }): Promise<CompanyExportBuildResult> {
  await ConnectDb();
  const companyObjectId = new mongoose.Types.ObjectId(params.companyId);
  const zip = new JSZip();
  const collections: ExportManifestCollection[] = [];
  const allDocuments: unknown[] = [];

  const sources: Array<{ entry: TenantCollectionEntry; filter: Record<string, unknown> }> = [
    { entry: COMPANY_COLLECTION, filter: { _id: companyObjectId } },
    ...TENANT_COLLECTIONS.map((entry) => ({ entry, filter: { companyId: companyObjectId } })),
  ];

  for (const { entry, filter } of sources) {
    const documents = await readCollection(entry, filter);
    const name = entry.model.collection.collectionName;
    const file = `data/${name}.json`;
    const content = serializeCollection(documents);
    zip.file(file, content);
    collections.push({ name, model: entry.modelName, file, count: documents.length, sha256: sha256Hex(content) });
    if (params.includeFiles) allDocuments.push(...documents);
  }

  const files = { count: 0, totalBytes: 0, missing: [] as string[] };
  if (params.includeFiles) {
    const storage = getStorageDriver();
    for (const key of collectStorageKeys(allDocuments, params.companyId)) {
      try {
        const stream = await storage.getObjectStream(key);
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const body = Buffer.concat(chunks);
        zip.file(`files/${key}`, body);
        files.count += 1;
        files.totalBytes += body.length;
      } catch {
        files.missing.push(key);
      }
    }
  }

  const manifest = buildManifest({
    appVersion: String((packageJson as { version?: string }).version || "0.0.0"),
    exportedAt: params.now ?? new Date(),
    companyId: params.companyId,
    includeFiles: params.includeFiles,
    collections,
    files,
  });
  zip.file("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
  zip.file("README.txt", buildReadme(manifest));

  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
  return { zip: buffer, manifest, counts: manifest.counts };
}

/**
 * Job body: claims the export (queued → running, atomic), builds, uploads, marks ready; failures → failed.
 * Returns the final status ("skipped" when the export was not queued any more, e.g. a duplicate job).
 */
export async function runCompanyExport(params: { exportId: string; companyId: string }): Promise<"ready" | "failed" | "skipped"> {
  await ConnectDb();
  const filter = { _id: new mongoose.Types.ObjectId(params.exportId), companyId: new mongoose.Types.ObjectId(params.companyId) };
  const claimed = await CompanyExport.findOneAndUpdate(
    { ...filter, status: "queued" },
    { $set: { status: "running", startedAt: new Date() } },
    { returnDocument: "after" }
  ).lean<{ includeFiles: boolean } | null>();
  if (!claimed) return "skipped";

  let uploadedKey: string | null = null;
  try {
    const result = await buildCompanyExport({ companyId: params.companyId, includeFiles: Boolean(claimed.includeFiles) });
    const key = exportZipStorageKey(params.companyId, randomUUID());
    await getStorageDriver().putObject({ key, body: result.zip, contentType: "application/zip" });
    uploadedKey = key;
    const finishedAt = new Date();
    const updated = await CompanyExport.updateOne(
      { ...filter, status: "running" },
      {
        $set: {
          status: "ready",
          storageKey: key,
          sizeBytes: result.zip.length,
          counts: result.counts,
          checksumSha256: sha256Hex(result.zip),
          error: null,
          finishedAt,
          expiresAt: exportExpiresAt(finishedAt),
        },
      }
    );
    if (updated.modifiedCount !== 1) throw new Error("export record changed while running");
    return "ready";
  } catch (error) {
    console.error("[company-export] failed", params.exportId, error);
    if (uploadedKey) await getStorageDriver().deleteObject(uploadedKey).catch(() => undefined);
    await CompanyExport.updateOne(
      { ...filter, status: { $in: ["queued", "running"] } },
      { $set: { status: "failed", error: createI18nKey(COMPANY_EXPORT_BUILD_FAILED), finishedAt: new Date() } }
    );
    return "failed";
  }
}
