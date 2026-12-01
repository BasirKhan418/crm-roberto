/**
 * M04: tenders (imported bills of quantities). Every function takes companyId first and filters by it
 * (00-GROUND-RULES §3). The original file record (`original.*`) is written once at creation and never updated.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import Project from "@/db/models/Project";
import TenderDocument from "@/db/models/TenderDocument";
import { recordAuditLog } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import { escapeRegex } from "@/lib/custom-fields/values";
import { createI18nKey } from "@/lib/i18n/messages";
import type { TenderSourceType, TenderStatus } from "@/lib/tenders/constants";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { TenderListQuery } from "@/validators/tender.schema";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type TenderResult<T> = { success: true; data: T } | Failure;

const fail = (status: number, key: string, field?: string): Failure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
});

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

export function isValidTenderId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

export type TenderOriginal = {
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  pageCount: number | null;
};

export type TenderRowRecord = {
  rowId: string;
  order: number;
  originalOrder: number;
  kind: "section" | "item" | "note" | "subtotal";
  number: string | null;
  level: number;
  parentRowId: string | null;
  description: string;
  unit: string | null;
  unitNormalized: string | null;
  quantity: number | null;
  unitPriceExcludingTax: number | null;
  vatRate: number | null;
  sourceRef: { page?: number | null; sheet?: string | null; cell?: string | null; line?: number | null; bbox?: number[] };
  confidence: number;
  issues: string[];
  editedByUser: boolean;
  hidden: boolean;
};

export type TenderRecord = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT | null;
  clientId: ObjectIdT | null;
  title: string;
  original: TenderOriginal;
  sourceType: TenderSourceType;
  status: TenderStatus;
  extraction: {
    method: string[];
    startedAt?: Date | null;
    finishedAt?: Date | null;
    durationMs?: number | null;
    ocrMeanConfidence: number | null;
    aiModel: string | null;
    error: string | null;
    attempts: number;
    columnMap: Record<string, unknown> | null;
    progress: number;
    removedHeaders: string[];
  };
  rows: TenderRowRecord[];
  rowsOriginal?: TenderRowRecord[];
  stats?: { rowCount?: number; itemCount?: number; sectionCount?: number; issueCount?: number } | null;
  quoteId: ObjectIdT | null;
  validatedAt: Date | null;
  validatedBy: ObjectIdT | null;
  createdBy: ObjectIdT;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type TenderListItem = Omit<TenderRecord, "rows" | "rowsOriginal" | "deletedAt" | "original"> & {
  original: Pick<TenderOriginal, "fileName" | "mimeType" | "sizeBytes" | "pageCount">;
  client: { _id: string; name: string } | null;
};

/** Fields returned by the list (never the rows, the snapshot or the storage key). */
const LIST_PROJECTION =
  "_id companyId projectId clientId title original.fileName original.mimeType original.sizeBytes original.pageCount sourceType status extraction.progress extraction.error extraction.attempts stats quoteId validatedAt createdBy createdAt updatedAt";

// ── references ───────────────────────────────────────────────────────────────

/** clientId / projectId must belong to the company; a project's client is used when no client is given. */
async function resolveReferences(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  clientId?: string | null;
  projectId?: string | null;
}): Promise<{ ok: true; clientId: ObjectIdT | null; projectId: ObjectIdT | null } | { ok: false; failure: Failure }> {
  let projectClientId: ObjectIdT | null = null;
  if (params.projectId) {
    const project = await Project.findOne({ _id: oid(params.projectId), companyId: params.companyId, deletedAt: null })
      .select("_id clientId")
      .lean<{ _id: ObjectIdT; clientId?: ObjectIdT | null } | null>();
    if (!project) return { ok: false, failure: fail(400, "tenders.invalidReference", "projectId") };
    projectClientId = project.clientId ?? null;
  }
  if (params.clientId) {
    if (!(await Client.exists(scopedFilter(params.scope, "user", { _id: oid(params.clientId) })))) {
      return { ok: false, failure: fail(400, "tenders.invalidReference", "clientId") };
    }
    if (projectClientId && String(projectClientId) !== params.clientId) {
      return { ok: false, failure: fail(400, "tenders.clientMismatch", "clientId") };
    }
  }
  return {
    ok: true,
    clientId: params.clientId ? oid(params.clientId) : projectClientId,
    projectId: params.projectId ? oid(params.projectId) : null,
  };
}

// ── create ───────────────────────────────────────────────────────────────────

export async function createTender(params: {
  companyId: IdLike;
  scope: TenantScope;
  createdBy: string;
  title: string;
  clientId?: string | null;
  projectId?: string | null;
  original: TenderOriginal;
  sourceType: TenderSourceType;
  ipAddress?: string | null;
}): Promise<TenderResult<{ tender: TenderRecord; duplicateOf: string | null }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const refs = await resolveReferences({ companyId, scope: params.scope, clientId: params.clientId, projectId: params.projectId });
  if (!refs.ok) return refs.failure;

  const duplicate = await TenderDocument.findOne({ companyId, "original.sha256": params.original.sha256, deletedAt: null })
    .select("_id")
    .sort({ createdAt: -1 })
    .lean<{ _id: ObjectIdT } | null>();

  const tender = (
    await TenderDocument.create({
      companyId,
      projectId: refs.projectId,
      clientId: refs.clientId,
      title: params.title,
      original: params.original,
      sourceType: params.sourceType,
      status: "queued",
      createdBy: oid(params.createdBy),
    })
  ).toObject() as TenderRecord;

  await recordAuditLog({
    entityType: "tender",
    entityId: String(tender._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.createdBy,
    newValue: {
      title: tender.title,
      sourceType: tender.sourceType,
      fileName: params.original.fileName,
      sizeBytes: params.original.sizeBytes,
      sha256: params.original.sha256,
    },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.createdBy, type: "created" });
  return { success: true, data: { tender, duplicateOf: duplicate ? String(duplicate._id) : null } };
}

// ── read ─────────────────────────────────────────────────────────────────────

/** Full tender (rows included, snapshot excluded unless asked). null when absent, deleted or of another company. */
export async function getTender(params: { companyId: IdLike; id: string; withSnapshot?: boolean }): Promise<TenderRecord | null> {
  await ConnectDb();
  if (!isValidTenderId(params.id)) return null;
  const query = TenderDocument.findOne({ _id: oid(params.id), companyId: oid(params.companyId), deletedAt: null });
  if (!params.withSnapshot) query.select("-rowsOriginal");
  return query.lean<TenderRecord | null>();
}

export type TenderStatusView = { _id: string; status: TenderStatus; progress: number; error: string | null; stats: TenderRecord["stats"]; updatedAt: Date };

/** Lightweight status for polling (no rows). */
export async function getTenderStatus(params: { companyId: IdLike; id: string }): Promise<TenderStatusView | null> {
  await ConnectDb();
  if (!isValidTenderId(params.id)) return null;
  const row = await TenderDocument.findOne({ _id: oid(params.id), companyId: oid(params.companyId), deletedAt: null })
    .select("_id status extraction.progress extraction.error stats updatedAt")
    .lean<Pick<TenderRecord, "_id" | "status" | "extraction" | "stats" | "updatedAt"> | null>();
  if (!row) return null;
  return {
    _id: String(row._id),
    status: row.status,
    progress: row.extraction?.progress ?? 0,
    error: row.extraction?.error ?? null,
    stats: row.stats ?? null,
    updatedAt: row.updatedAt,
  };
}

export async function listTenders(params: {
  companyId: IdLike;
  query: TenderListQuery;
}): Promise<{ items: TenderListItem[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const { status, clientId, projectId, search, page, limit } = params.query;
  const filter: Record<string, unknown> = { companyId, deletedAt: null };
  if (status) filter.status = status;
  if (clientId) filter.clientId = oid(clientId);
  if (projectId) filter.projectId = oid(projectId);
  if (search) {
    const pattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ title: pattern }, { "original.fileName": pattern }];
  }

  const [total, rows] = await Promise.all([
    TenderDocument.countDocuments(filter),
    TenderDocument.find(filter)
      .select(LIST_PROJECTION)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean<Array<Omit<TenderListItem, "client">>>(),
  ]);

  const clientIds = [...new Set(rows.map((row) => (row.clientId ? String(row.clientId) : "")).filter(Boolean))];
  const clients = clientIds.length
    ? await Client.find({ _id: { $in: clientIds.map(oid) }, companyId })
        .select("_id fullName companyName")
        .lean<Array<{ _id: ObjectIdT; fullName?: string; companyName?: string | null }>>()
    : [];
  const names = new Map(clients.map((client) => [String(client._id), client.companyName || client.fullName || ""]));

  return {
    items: rows.map((row) => ({
      ...row,
      client: row.clientId ? { _id: String(row.clientId), name: names.get(String(row.clientId)) ?? "" } : null,
    })),
    pagination: buildPagination(page, limit, total),
  };
}

// ── status / extraction ──────────────────────────────────────────────────────

/** Sets the status (and extraction fields) of a non-deleted tender, optionally only from given statuses. */
export async function setTenderStatus(params: {
  companyId: IdLike;
  id: IdLike;
  status: TenderStatus;
  fromStatuses?: TenderStatus[];
  set?: Record<string, unknown>;
  inc?: Record<string, number>;
}): Promise<boolean> {
  await ConnectDb();
  const filter: Record<string, unknown> = { _id: oid(params.id), companyId: oid(params.companyId), deletedAt: null };
  if (params.fromStatuses) filter.status = { $in: params.fromStatuses };
  const result = await TenderDocument.updateOne(filter, {
    $set: { status: params.status, ...(params.set ?? {}) },
    ...(params.inc ? { $inc: params.inc } : {}),
  });
  return result.modifiedCount === 1;
}

/** POST /api/tenders/[id]/retry: only a failed tender goes back to "queued". */
export async function requeueFailedTender(params: {
  companyId: IdLike;
  id: string;
  userId: string;
  ipAddress?: string | null;
}): Promise<TenderResult<TenderRecord>> {
  await ConnectDb();
  if (!isValidTenderId(params.id)) return fail(404, "tenders.notFound");
  const companyId = oid(params.companyId);
  const updated = await TenderDocument.findOneAndUpdate(
    { _id: oid(params.id), companyId, deletedAt: null, status: "failed" },
    { $set: { status: "queued", "extraction.error": null, "extraction.progress": 0 } },
    { returnDocument: "after" }
  )
    .select("-rowsOriginal")
    .lean<TenderRecord | null>();
  if (!updated) {
    const exists = await TenderDocument.exists({ _id: oid(params.id), companyId, deletedAt: null });
    return exists ? fail(409, "tenders.retryNotFailed") : fail(404, "tenders.notFound");
  }
  await recordAuditLog({
    entityType: "tender",
    entityId: params.id,
    companyId: String(companyId),
    action: "extraction_retried",
    performedBy: params.userId,
    newValue: { attempts: updated.extraction?.attempts ?? 0 },
    ipAddress: params.ipAddress,
  });
  return { success: true, data: updated };
}

// ── delete ───────────────────────────────────────────────────────────────────

/** Soft delete; a validated tender (it produced a quote) cannot be deleted (409). */
export async function softDeleteTender(params: {
  companyId: IdLike;
  id: string;
  userId: string;
  ipAddress?: string | null;
}): Promise<TenderResult<{ _id: string }>> {
  await ConnectDb();
  if (!isValidTenderId(params.id)) return fail(404, "tenders.notFound");
  const companyId = oid(params.companyId);
  const current = await TenderDocument.findOne({ _id: oid(params.id), companyId, deletedAt: null })
    .select("_id status title")
    .lean<{ _id: ObjectIdT; status: TenderStatus; title: string } | null>();
  if (!current) return fail(404, "tenders.notFound");
  if (current.status === "validated") return fail(409, "tenders.deleteValidated");

  const result = await TenderDocument.updateOne(
    { _id: current._id, companyId, deletedAt: null, status: { $ne: "validated" } },
    { $set: { deletedAt: new Date() } }
  );
  if (result.modifiedCount !== 1) return fail(409, "tenders.deleteValidated");

  await recordAuditLog({
    entityType: "tender",
    entityId: params.id,
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.userId,
    oldValue: { title: current.title, status: current.status },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.userId, type: "deleted" });
  return { success: true, data: { _id: params.id } };
}
