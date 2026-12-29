/**
 * Client report 29 Dec 2026 — Settings → Files. Compares every file the company's records point to with what the storage
 * holds, and puts missing originals back: an uploaded file is recognised by its content (SHA-256), then copied to every
 * place that misses it, under the key the records already have. Nothing in the records changes and an existing file is
 * never replaced. Works for every module: the list comes from the records of all tenant collections. Server-only.
 */
import { createHash } from "crypto";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import TenderDocument from "@/db/models/TenderDocument";
import { recordAuditLog } from "@/db/repository/audit";
import { TENANT_COLLECTIONS } from "@/lib/exports/tenant-collections";
import { createI18nKey } from "@/lib/i18n/messages";
import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { fileRecordsOf, matchFile, type FileModule, type FileRecord } from "@/lib/storage/file-records";
import { buildCompanyStorageKey, companyStoragePrefix, isCompanyStorageKey } from "@/lib/storage/keys";
import { UPLOAD_LIMITS, validateUpload } from "@/lib/storage/limits";
import { isMissingFile } from "@/lib/storage/missing-file";

type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
type Result<T> = { success: true; data: T } | Failure;
const fail = (status: number, key: string): Failure => ({ success: false, status, message: createI18nKey(`fileRecovery.errors.${key}`) });

/** Field names that can hold a stored file (a storage key or the address of a logo / catalogue image). */
export const FILE_FIELD = /(storageKey|s3Key|thumbnailKey|signatureKey|attachmentKey|logoKey|imageKey|photoKey|(logo|image|attachment|photo)Url|^url)$/i;
/** Logs repeat keys of files that were replaced or deleted on purpose. */
const NOT_FILES = new Set(["AuditLog", "Activity", "ActivityLog", "Notification", "SecurityEvent", "CompanyExport"]);

/** True when the schema (sub-documents and arrays included) has a field for a stored file, or free content. */
function holdsFiles(schema: mongoose.Schema, depth = 0): boolean {
  let found = false;
  schema.eachPath((name, type) => {
    if (found) return;
    const nested = (type as unknown as { schema?: mongoose.Schema }).schema;
    if (nested && depth < 6) found = holdsFiles(nested, depth + 1);
    else found = FILE_FIELD.test(name.split(".").pop() ?? "") || type.instance === "Mixed";
  });
  return found;
}

export const FILE_COLLECTIONS = TENANT_COLLECTIONS.filter((entry) => !NOT_FILES.has(entry.modelName) && holdsFiles(entry.model.schema));

async function allFiles(companyId: ObjectIdT): Promise<Map<string, FileRecord>> {
  const files = new Map<string, FileRecord>();
  for (const { model, modelName } of FILE_COLLECTIONS) {
    // The company itself has no companyId; a record in the bin keeps its file only until it is restored, so it counts too.
    const cursor = model.find(modelName === "Company" ? { _id: companyId } : { companyId }).lean().cursor();
    for await (const document of cursor) {
      for (const file of fileRecordsOf(document as Record<string, unknown>, String(companyId))) {
        const known = files.get(file.key);
        // Several records can point to one file: the most telling one is kept.
        files.set(file.key, known ? { ...file, record: known.record ?? file.record, fileName: known.fileName ?? file.fileName, size: known.size ?? file.size, sha256: known.sha256 ?? file.sha256, generated: known.generated && file.generated } : file);
      }
    }
  }
  return files;
}

export async function checkCompanyFiles(companyId: ObjectIdT): Promise<{ total: number; missing: FileRecord[] }> {
  await ConnectDb();
  const storage = getStorageDriver();
  const prefix = companyStoragePrefix(companyId);
  const [files, present] = await Promise.all([allFiles(companyId), storage.listKeys(prefix)]);
  const missing: FileRecord[] = [];
  for (const file of files.values()) {
    if (file.key.startsWith(prefix) ? present.has(file.key) : await storage.exists(file.key)) continue;
    missing.push(file);
  }
  return { total: files.size, missing: missing.sort((a, b) => a.module.localeCompare(b.module) || (a.record ?? "").localeCompare(b.record ?? "")) };
}

/** What the page shows: no storage key of a file, only its place in the list. */
export type MissingFileView = { id: string; module: FileModule; record: string | null; fileName: string | null; size: number | null; generated: boolean };
const idOf = (file: FileRecord) => createHash("sha256").update(file.key).digest("hex").slice(0, 24);
export const missingFileView = (file: FileRecord): MissingFileView => ({ id: idOf(file), module: file.module, record: file.record, fileName: file.fileName ?? file.key.split("/").pop()?.replace(/^[0-9a-f-]{36}-/, "") ?? null, size: file.size, generated: file.generated });

export async function prepareRestoreUpload(companyId: ObjectIdT, file: { fileName: string; mimeType: string; size: number }): Promise<Result<{ uploadUrl: string; storageKey: string }>> {
  const check = validateUpload({ area: "restore", contentType: file.mimeType, sizeBytes: file.size });
  if (!check.ok) return { success: false, status: 400, message: check.message, field: "file" };
  const storageKey = buildCompanyStorageKey({ companyId, area: "restore", fileName: file.fileName });
  return { success: true, data: { uploadUrl: await getStorageDriver().presignPut({ key: storageKey, contentType: file.mimeType, expiresIn: DEFAULT_PRESIGN_EXPIRES_SECONDS }), storageKey } };
}

async function fingerprint(key: string): Promise<{ sha256: string; size: number } | null | "too_large"> {
  try {
    const hash = createHash("sha256");
    let size = 0;
    const stream = await getStorageDriver().getObjectStream(key);
    for await (const chunk of stream) {
      const buffer = Buffer.from(chunk as Uint8Array);
      size += buffer.length;
      if (size > UPLOAD_LIMITS.restore.maxBytes) {
        stream.destroy();
        return "too_large";
      }
      hash.update(buffer);
    }
    return { sha256: hash.digest("hex"), size };
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
}

/** Copies `source` to the missing keys; a key that has a file by now is left alone. */
async function putBack(source: string, files: FileRecord[]): Promise<FileRecord[]> {
  const storage = getStorageDriver();
  const done: FileRecord[] = [];
  for (const file of files) {
    if (await storage.exists(file.key)) continue;
    await storage.copyObject(source, file.key);
    done.push(file);
  }
  return done;
}

export type RestoreOutcome = { restored: MissingFileView[]; /** Same name and size, content not comparable: a person decides. */ likely: MissingFileView[] };

/** `confirmIds`: the likely matches a person accepted for this upload. */
export async function restoreFile(params: { companyId: ObjectIdT; userId: string; storageKey: string; fileName: string; confirmIds?: string[]; ipAddress?: string | null }): Promise<Result<RestoreOutcome>> {
  await ConnectDb();
  const { companyId, storageKey } = params;
  if (!isCompanyStorageKey({ companyId, key: storageKey, area: "restore" })) return fail(400, "notStaged");
  const file = await fingerprint(storageKey);
  if (!file) return fail(400, "notStaged");
  const storage = getStorageDriver();
  if (file === "too_large") {
    await storage.deleteObject(storageKey);
    return fail(400, "tooLarge");
  }
  const { missing } = await checkCompanyFiles(companyId);
  const { exact, likely } = matchFile({ ...file, fileName: params.fileName }, missing);
  const accepted = likely.filter((row) => params.confirmIds?.includes(idOf(row)));
  const restored = await putBack(storageKey, [...exact, ...accepted]);
  const open = params.confirmIds ? [] : likely;
  // Kept only while a person still has to decide.
  if (open.length === 0) await storage.deleteObject(storageKey);
  if (restored.length > 0) {
    await recordAuditLog({ entityType: "companySettings", entityId: String(companyId), companyId: String(companyId), action: "restored", performedBy: params.userId, fieldName: "files", newValue: { fileName: params.fileName, sha256: file.sha256, confirmedByName: accepted.length > 0, places: restored.map((row) => ({ module: row.module, record: row.record })) }, ipAddress: params.ipAddress ?? null });
  }
  return { success: true, data: { restored: restored.map(missingFileView), likely: open.map(missingFileView) } };
}

/**
 * The same tender file imported again: the company's older tenders with exactly this content get their original back when
 * the storage lost it. Never stops the import.
 */
export async function healTenderOriginals(companyId: ObjectIdT, sha256: string, storageKey: string): Promise<number> {
  try {
    const storage = getStorageDriver();
    const rows = await TenderDocument.find({ companyId, "original.sha256": sha256, "original.storageKey": { $ne: storageKey } }).select("original.storageKey").limit(100).lean<Array<{ original?: { storageKey?: string } }>>();
    let healed = 0;
    for (const row of rows) {
      const key = row.original?.storageKey;
      if (!key || (await storage.exists(key))) continue;
      await storage.copyObject(storageKey, key);
      healed += 1;
    }
    return healed;
  } catch (error) {
    console.error("[file-recovery] tender originals not healed", { error: (error as Error)?.name });
    return 0;
  }
}
