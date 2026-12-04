/**
 * M10/B4: Super Admin per-company exports (admin routes only; the company always comes from the URL [id], every query
 * filters by it). Responses never contain storage keys.
 *
 * Concurrency rule (M10/B4 decision): at most ONE queued/running export per company → a second request answers 409
 * adminCompanyExport.errors.alreadyRunning. A queued/running export older than STALE_AFTER_MS (worker died) no longer
 * blocks: it is marked failed (errors.stale) when the next request arrives.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Admin from "@/db/models/Admin";
import Company from "@/db/models/Company";
import CompanyExport from "@/db/models/CompanyExport";
import { recordAuditLog } from "@/db/repository/audit";
import {
  effectiveExportStatus,
  EXPORT_DOWNLOAD_URL_SECONDS,
  exportDownloadFileName,
  exportExpiresAt,
} from "@/lib/exports/export-format";
import { createI18nKey } from "@/lib/i18n/messages";
import { getStorageDriver } from "@/lib/storage/driver";

export const COMPANY_EXPORT_LIST_LIMIT = 20;
export const STALE_AFTER_MS = 2 * 60 * 60 * 1000;

type ObjectId = mongoose.Types.ObjectId;

type ExportRow = {
  _id: ObjectId;
  companyId: ObjectId;
  requestedByAdminId: ObjectId;
  status: "queued" | "running" | "ready" | "failed" | "expired";
  includeFiles: boolean;
  storageKey: string | null;
  sizeBytes: number;
  counts?: Record<string, number> | Map<string, number> | null;
  checksumSha256: string | null;
  error: string | null;
  expiresAt: Date;
  createdAt: Date;
  finishedAt?: Date | null;
};

export type CompanyExportItem = {
  id: string;
  status: "queued" | "running" | "ready" | "failed" | "expired";
  includeFiles: boolean;
  sizeBytes: number;
  counts: Record<string, number>;
  totalDocuments: number;
  checksumSha256: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  requestedBy: { id: string; name: string | null; email: string | null };
};

export type RequestExportResult =
  | { ok: true; exportId: string }
  | { ok: false; status: 404 | 409; message: string };

const toId = (value: string) => new mongoose.Types.ObjectId(value);

async function companyExists(companyId: ObjectId): Promise<{ slug: string | null } | null> {
  return Company.findOne({ _id: companyId }).select("slug").lean<{ slug?: string | null } | null>().then((row) => (row ? { slug: row.slug ?? null } : null));
}

function countsOf(value: ExportRow["counts"]): Record<string, number> {
  if (!value) return {};
  return value instanceof Map ? Object.fromEntries(value) : { ...value };
}

/** Marks every "ready" export of the company past its expiry as "expired" and deletes its ZIP (best effort). */
async function expireDueExports(companyId: ObjectId, now: Date): Promise<void> {
  const due = await CompanyExport.find({ companyId, status: "ready", expiresAt: { $lte: now } })
    .select("_id storageKey")
    .lean<Array<{ _id: ObjectId; storageKey: string | null }>>();
  for (const row of due) {
    const updated = await CompanyExport.updateOne({ _id: row._id, companyId, status: "ready" }, { $set: { status: "expired", storageKey: null } });
    if (updated.modifiedCount === 1 && row.storageKey) await getStorageDriver().deleteObject(row.storageKey).catch(() => undefined);
  }
}

/** POST: validates the company, enforces one active export, creates the record (queued) and audits the request. */
export async function requestCompanyExport(params: {
  companyId: string;
  includeFiles: boolean;
  adminId: string;
  ipAddress?: string | null;
  now?: Date;
}): Promise<RequestExportResult> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const companyId = toId(params.companyId);
  if (!(await companyExists(companyId))) return { ok: false, status: 404, message: createI18nKey("adminCompanyExport.errors.companyNotFound") };

  const staleBefore = new Date(now.getTime() - STALE_AFTER_MS);
  await CompanyExport.updateMany(
    { companyId, status: { $in: ["queued", "running"] }, createdAt: { $lt: staleBefore } },
    { $set: { status: "failed", error: createI18nKey("adminCompanyExport.errors.stale"), finishedAt: now } }
  );
  const active = { companyId, status: { $in: ["queued", "running"] } };
  if (await CompanyExport.exists(active)) return { ok: false, status: 409, message: createI18nKey("adminCompanyExport.errors.alreadyRunning") };

  const created = await CompanyExport.create({
    companyId,
    requestedByAdminId: toId(params.adminId),
    status: "queued",
    includeFiles: params.includeFiles,
    expiresAt: exportExpiresAt(now),
  });
  // Two concurrent requests can both pass the exists() check: the oldest active record wins, the other is removed.
  const oldest = await CompanyExport.findOne(active).sort({ createdAt: 1, _id: 1 }).select("_id").lean<{ _id: ObjectId } | null>();
  if (oldest && String(oldest._id) !== String(created._id)) {
    await CompanyExport.deleteOne({ _id: created._id, companyId });
    return { ok: false, status: 409, message: createI18nKey("adminCompanyExport.errors.alreadyRunning") };
  }

  await recordAuditLog({
    entityType: "companyExport",
    entityId: String(created._id),
    companyId: params.companyId,
    action: "company_export.requested",
    performedBy: params.adminId,
    newValue: { includeFiles: params.includeFiles },
    ipAddress: params.ipAddress ?? null,
    source: "api",
    performedAt: now,
  });
  return { ok: true, exportId: String(created._id) };
}

/** GET list: latest 20 exports of the company (expired ones reported and persisted as "expired"); null = unknown company. */
export async function listCompanyExports(companyIdValue: string, now: Date = new Date()): Promise<CompanyExportItem[] | null> {
  await ConnectDb();
  const companyId = toId(companyIdValue);
  if (!(await companyExists(companyId))) return null;
  await expireDueExports(companyId, now);

  const rows = await CompanyExport.find({ companyId })
    .sort({ createdAt: -1 })
    .hint({ companyId: 1, createdAt: -1 })
    .limit(COMPANY_EXPORT_LIST_LIMIT)
    .select("-storageKey")
    .lean<ExportRow[]>();
  const adminIds = [...new Set(rows.map((row) => String(row.requestedByAdminId)))].map(toId);
  const admins = adminIds.length
    ? await Admin.find({ _id: { $in: adminIds } }).select("_id name email").lean<Array<{ _id: ObjectId; name?: string; email?: string }>>()
    : [];
  const adminById = new Map(admins.map((admin) => [String(admin._id), admin]));

  return rows.map((row) => {
    const counts = countsOf(row.counts);
    const admin = adminById.get(String(row.requestedByAdminId));
    const status = effectiveExportStatus(row.status, row.expiresAt, now);
    return {
      id: String(row._id),
      status,
      includeFiles: Boolean(row.includeFiles),
      sizeBytes: row.sizeBytes ?? 0,
      counts,
      totalDocuments: Object.values(counts).reduce((sum, value) => sum + (Number(value) || 0), 0),
      checksumSha256: row.checksumSha256 ?? null,
      error: row.error ?? null,
      createdAt: new Date(row.createdAt).toISOString(),
      finishedAt: row.finishedAt ? new Date(row.finishedAt).toISOString() : null,
      expiresAt: status === "ready" || status === "expired" ? new Date(row.expiresAt).toISOString() : null,
      requestedBy: { id: String(row.requestedByAdminId), name: admin?.name ?? null, email: admin?.email ?? null },
    };
  });
}

/**
 * GET download: a 300 s presigned URL of a READY, not expired export of THIS company (else null → 404); audited.
 */
export async function getCompanyExportDownloadUrl(params: {
  companyId: string;
  exportId: string;
  adminId: string;
  ipAddress?: string | null;
  now?: Date;
}): Promise<string | null> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const companyId = toId(params.companyId);
  const row = await CompanyExport.findOne({ _id: toId(params.exportId), companyId })
    .select("_id status storageKey expiresAt createdAt")
    .lean<Pick<ExportRow, "_id" | "status" | "storageKey" | "expiresAt" | "createdAt"> | null>();
  if (!row || !row.storageKey || effectiveExportStatus(row.status, row.expiresAt, now) !== "ready") return null;
  const company = await companyExists(companyId);
  if (!company) return null;

  const url = await getStorageDriver().presignGet({
    key: row.storageKey,
    expiresIn: EXPORT_DOWNLOAD_URL_SECONDS,
    downloadFileName: exportDownloadFileName(company.slug, new Date(row.createdAt)),
    disposition: "attachment",
    contentType: "application/zip",
  });
  await recordAuditLog({
    entityType: "companyExport",
    entityId: String(row._id),
    companyId: params.companyId,
    action: "company_export.downloaded",
    performedBy: params.adminId,
    ipAddress: params.ipAddress ?? null,
    source: "api",
    performedAt: now,
  });
  return url;
}
