/**
 * M04: tenders (imported bills of quantities). Every function takes companyId first and filters by it
 * (00-GROUND-RULES §3). The original file record (`original.*`) is written once at creation and never updated.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import Supplier from "@/db/models/Supplier";
import Project from "@/db/models/Project";
import TenderDocument from "@/db/models/TenderDocument";
import { recordAuditLog } from "@/db/repository/audit";
import { createLinkedDocument } from "@/db/repository/document";
import { datasheetCategoryId, fileTenderDatasheets } from "@/db/repository/tender-datasheets";
import { createQuote, type GeneralContractorRecord } from "@/db/repository/quote";
import { emitActivityChanged } from "@/lib/activity-events";
import { escapeRegex } from "@/lib/custom-fields/values";
import { createI18nKey } from "@/lib/i18n/messages";
import type { TenderSourceType, TenderStatus } from "@/lib/tenders/constants";
import type { TenderDocumentInfo } from "@/lib/tenders/document-info";
import type { TenderAcceptChannel, TenderAttachmentKind, TenderResponseStatus } from "@/lib/tenders/response";
import type { TenderSubtotalKind, TenderZone } from "@/lib/tenders/zones";
import {
  applyRowEdits,
  itemsMissingQuantity,
  recomputeTenderRows,
  resetRowFromSnapshot,
  rowsToCheck,
  type RowEditFailureCode,
  type TenderRowEdit,
} from "@/lib/tenders/review";
import { computeTenderStats } from "@/lib/tenders/stats";
import { answerFilesToFile } from "@/lib/tenders/answer-files";
import { computeTenderPricing } from "@/lib/tenders/pricing";
import { buildSentOffer, offerKey, type SentOffer } from "@/lib/tenders/sent-offer";
import { autoNumbers } from "@/lib/tenders/review-editor";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { PaymentStepType } from "@/lib/quotes/terms";
import { createQuoteSchema } from "@/validators/quote.schema";
import type { TenderListQuery } from "@/validators/tender.schema";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
export type Failure = { success: false; status: number; message: string; field?: string; details?: Record<string, unknown> };
export type TenderResult<T> = { success: true; data: T } | Failure;

export const fail = (status: number, key: string, field?: string, details?: Record<string, unknown>): Failure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
  ...(details ? { details } : {}),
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
  sourceRef: { page?: number | null; sheet?: string | null; cell?: string | null; line?: number | null; bbox?: number[]; /** Every line of the row: [page, x, y, width, height]. */ boxes?: number[][]; quantityPage?: number | null };
  confidence: number;
  issues: string[];
  editedByUser: boolean;
  hidden: boolean;
  /** v3 I14: why the extraction hid this row (document header, totals or conditions); null when visible. */
  hiddenReason?: string | null;
  /** v3 I24: a person marked this row's alerts as checked ("Vérifié"): they no longer block the quote. */
  verified?: boolean;
  /** Client report B3: option / variant « non comprise dans le total »: out of the total, a text line of the quote. */
  option?: boolean;
  /**
   * Client report 18 Dec 2026 B3: the article is printed « PM » (pour mémoire) or « Inclus » instead of a price: a
   * valid line at 0 € that shows that word on the review screen, the quote and its PDF.
   */
  mention?: "pm" | "included" | null;
  /** Client spec 21 Dec 2026 §2.4: an option printed « Variante ». */
  variant?: boolean;
  /** §2.3: « Marque et produit proposé » text and its « fiche technique à joindre » flag. */
  proposedProduct?: string | null;
  requiresDatasheet?: boolean;
  /** §2.3: « À reporter » / « Report » / « TOTAL » rows (kind subtotal), never quote lines. */
  subtotalKind?: TenderSubtotalKind | null;
  /** §2.4: special line added on the response screen. */
  addedByUser?: boolean;
};

export type TenderAttachmentRecord = {
  attachmentId: string;
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: TenderAttachmentKind;
  rowId: string | null;
  uploadedAt: Date | null;
  uploadedBy: ObjectIdT | null;
};

export type TenderStoredFile = { storageKey: string; fileName: string; mimeType: string; sizeBytes: number; generatedAt: Date | null; fingerprint?: string | null };

/** Client spec 21 Dec 2026 §2 (AO): the answer to the general contractor (absent on older tenders). */
export type TenderResponseFields = {
  responseStatus?: TenderResponseStatus | null;
  response?: {
    senderEmail?: string | null;
    senderName?: string | null;
    senderPhone?: string | null;
    senderClientId?: ObjectIdT | null;
    senderSupplierId?: ObjectIdT | null;
    ccEmails?: string[];
    contact?: { name?: string | null; email?: string | null; phone?: string | null } | null;
    projectReference?: string | null;
    siteLocation?: string | null;
    lot?: string | null;
    submissionDeadline?: Date | null;
    plannedStartDate?: Date | null;
    attachments?: TenderAttachmentRecord[];
    deadlineReminders?: string[];
  } | null;
  zones?: TenderZone[];
  zonesDetectedAt?: Date | null;
  zonesFilledAt?: Date | null;
  zonesVersion?: number | null;
  pricing?: { adjustmentPercent?: number; vatRate?: number; validityDays?: number; leadTime?: string | null; reservations?: string | null; signatoryName?: string | null; signatoryTitle?: string | null; updatedAt?: Date | null } | null;
  pricedFile?: TenderStoredFile | null;
  offerLetter?: TenderStoredFile | null;
  /** Client report 24 Dec 2026 P1-05: prices of the last offer sent (lib/tenders/sent-offer.ts). */
  sentOffer?: SentOffer | null;
  sentOfferUnlockedAt?: Date | null;
  answeredAt?: Date | null;
  answerSendId?: ObjectIdT | null;
  acceptance?: { channel?: TenderAcceptChannel | null; date?: Date | null; contactName?: string | null; contactPhone?: string | null; contactEmail?: string | null; location?: string | null; orderReference?: string | null; note?: string | null; attachmentId?: string | null; recordedAt?: Date | null; recordedBy?: ObjectIdT | null } | null;
  closure?: { reason?: string | null; at?: Date | null; by?: ObjectIdT | null } | null;
  responseHistory?: Array<{ status: TenderResponseStatus; at: Date; by: ObjectIdT | null }>;
};

export type TenderRecord = TenderResponseFields & {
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
  /** v3 I14: what the document says about the work (lib/tenders/document-info.ts); null for older imports. */
  documentInfo?: TenderDocumentInfo | null;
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
  "_id companyId projectId clientId title original.fileName original.mimeType original.sizeBytes original.pageCount sourceType status extraction.progress extraction.error extraction.attempts stats quoteId validatedAt createdBy createdAt updatedAt responseStatus response.submissionDeadline response.projectReference response.lot response.siteLocation answeredAt";

// ── references ───────────────────────────────────────────────────────────────

/** clientId / projectId must belong to the company; a project's client is used when no client is given. */
export async function resolveReferences(params: {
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

/** Client list 23 Dec 2026 §1: the contact linked as sender must be one of the company's. */
export async function checkSenderLink(scope: TenantScope, sender: { senderClientId?: unknown; senderSupplierId?: unknown } | null | undefined): Promise<Failure | null> {
  if (sender?.senderClientId && !(await Client.exists(scopedFilter(scope, "user", { _id: oid(String(sender.senderClientId)) })))) return fail(400, "tenders.invalidReference", "response.senderClientId");
  if (sender?.senderSupplierId && !(await Supplier.exists(scopedFilter(scope, "user", { _id: oid(String(sender.senderSupplierId)) })))) return fail(400, "tenders.invalidReference", "response.senderSupplierId");
  return null;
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
  /** Client spec 21 Dec 2026 §2.2: information typed at import, and the attachments (already checked). */
  response?: TenderResponseFields["response"];
}): Promise<TenderResult<{ tender: TenderRecord; duplicateOf: string | null }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const refs = await resolveReferences({ companyId, scope: params.scope, clientId: params.clientId, projectId: params.projectId });
  if (!refs.ok) return refs.failure;
  const senderFailure = await checkSenderLink(params.scope, params.response);
  if (senderFailure) return senderFailure;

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
      responseStatus: "received",
      ...(params.response ? { response: params.response } : {}),
      responseHistory: [{ status: "received", at: new Date(), by: oid(params.createdBy) }],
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

/**
 * v3 I24: the latest tender of the company made from the same file (same sha256), so the upload dialog can warn
 * before the file is imported a second time. Null when there is none.
 */
export async function findTenderDuplicate(params: { companyId: IdLike; sha256: string }): Promise<{ _id: string; title: string; status: TenderStatus; createdAt: Date } | null> {
  await ConnectDb();
  const found = await TenderDocument.findOne({ companyId: oid(params.companyId), "original.sha256": params.sha256, deletedAt: null })
    .select("_id title status createdAt")
    .sort({ createdAt: -1 })
    .lean<{ _id: ObjectIdT; title: string; status: TenderStatus; createdAt: Date } | null>();
  return found ? { _id: String(found._id), title: found.title, status: found.status, createdAt: found.createdAt } : null;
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
  const { status, check, clientId, projectId, search, page, limit } = params.query;
  const filter: Record<string, unknown> = { companyId, deletedAt: null };
  if (status) filter.status = status;
  // Client report 28 Dec 2026 BUG-02: same rule as the badge (an accepted offer has nothing left to check).
  if (check === "to_check") Object.assign(filter, { status: "review", responseStatus: { $ne: "accepted" }, "stats.issueCount": { $gt: 0 } });
  if (check === "checked") Object.assign(filter, { status: "review", "stats.itemCount": { $gt: 0 }, $and: [{ $or: [{ responseStatus: "accepted" }, { "stats.issueCount": { $in: [0, null] } }] }] });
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

/**
 * POST /api/tenders/[id]/retry: a failed tender goes back to "queued", and so does one read without any article
 * (client report I9: shown as « Échec de lecture », its Retry button must work too).
 */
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
    { _id: oid(params.id), companyId, deletedAt: null, $or: [{ status: "failed" }, { status: "review", "stats.itemCount": { $in: [0, null] } }] },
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

// ── review (M04/B5) ──────────────────────────────────────────────────────────

const ROW_EDIT_FAILURE_KEYS: Record<RowEditFailureCode, string> = {
  duplicateRowId: "tenders.review.duplicateRowId",
  sourceRowDeleted: "tenders.review.sourceRowDeleted",
  rowIdReserved: "tenders.review.rowIdReserved",
  tooManyRows: "tenders.validation.tooManyRows",
};

/** The tender must exist (404), be in review (409 notEditable) and, when given, still be at `baseUpdatedAt` (409 conflict). */
async function loadReviewable(params: {
  companyId: ObjectIdT;
  id: string;
  baseUpdatedAt?: Date;
}): Promise<{ ok: true; tender: TenderRecord } | { ok: false; failure: Failure }> {
  const tender = await getTender({ companyId: params.companyId, id: params.id, withSnapshot: true });
  if (!tender) return { ok: false, failure: fail(404, "tenders.notFound") };
  if (tender.status !== "review") {
    return { ok: false, failure: fail(409, "tenders.review.notEditable", undefined, { status: tender.status, quoteId: tender.quoteId ? String(tender.quoteId) : null }) };
  }
  if (params.baseUpdatedAt && new Date(tender.updatedAt).getTime() !== params.baseUpdatedAt.getTime()) {
    return { ok: false, failure: fail(409, "tenders.review.conflict", undefined, { updatedAt: tender.updatedAt }) };
  }
  return { ok: true, tender };
}

/** Writes recomputed rows + stats only if nobody saved in between (same updatedAt, still in review). */
async function saveReviewedRows(params: { companyId: ObjectIdT; tender: TenderRecord; rows: TenderRowRecord[] }): Promise<TenderResult<TenderRecord>> {
  const updated = await TenderDocument.findOneAndUpdate(
    { _id: params.tender._id, companyId: params.companyId, deletedAt: null, status: "review", updatedAt: params.tender.updatedAt },
    { $set: { rows: params.rows, stats: computeTenderStats(params.rows) } },
    { returnDocument: "after", runValidators: true }
  )
    .select("-rowsOriginal")
    .lean<TenderRecord | null>();
  if (!updated) {
    const latest = await getTender({ companyId: params.companyId, id: String(params.tender._id) });
    if (!latest) return fail(404, "tenders.notFound");
    if (latest.status !== "review") return fail(409, "tenders.review.notEditable", undefined, { status: latest.status, quoteId: latest.quoteId ? String(latest.quoteId) : null });
    return fail(409, "tenders.review.conflict", undefined, { updatedAt: latest.updatedAt });
  }
  return { success: true, data: updated };
}

/**
 * Client report 24 Dec 2026 P1-05: the prices of an offer already sent change only after a confirmation (409 with the
 * date of the send otherwise). The confirmation holds until the next send; the prices sent stay on the tender — an
 * offer sent before they were kept takes the prices it has at that moment.
 */
export async function sentOfferGuard(params: { tender: TenderRecord; changes: boolean; confirmed: boolean; userId: string; ipAddress?: string | null }): Promise<Failure | null> {
  const { tender } = params;
  if (!params.changes || !tender.answeredAt || tender.sentOfferUnlockedAt) return null;
  if (!params.confirmed) return fail(409, "tenderResponse.sentOffer.confirmRequired", undefined, { sentOfferAt: tender.sentOffer?.at ?? tender.answeredAt });
  const pricing = computeTenderPricing(tender.rows, tender.zones ?? [], { adjustmentPercent: tender.pricing?.adjustmentPercent ?? 0, vatRate: tender.pricing?.vatRate ?? 17 });
  const sentOffer = tender.sentOffer ?? buildSentOffer(tender.rows, pricing, new Date(tender.answeredAt), tender.answerSendId ? String(tender.answerSendId) : null);
  // Not an edit of the rows: `updatedAt` (the version the screen saves on) does not move.
  await TenderDocument.updateOne({ _id: tender._id, companyId: tender.companyId }, { $set: { sentOffer, sentOfferUnlockedAt: new Date() } }, { timestamps: false });
  await recordAuditLog({
    entityType: "tender",
    entityId: String(tender._id),
    companyId: String(tender.companyId),
    action: "updated",
    performedBy: params.userId,
    fieldName: "sentOffer",
    newValue: { unlocked: true, sentAt: sentOffer.at, offerExclTax: sentOffer.offerExclTax },
    ipAddress: params.ipAddress,
  });
  return null;
}

/**
 * PATCH /api/tenders/[id]/rows: the whole ordered list (optimistic concurrency on updatedAt). The server checks the
 * operations (lib/tenders/review.ts) and recomputes level, parents, issues and stats.
 */
export async function updateTenderRows(params: {
  companyId: IdLike;
  id: string;
  userId: string;
  rows: TenderRowEdit[];
  baseUpdatedAt: Date;
  /** The user confirmed changing the prices of an offer already sent. */
  confirmSentChange?: boolean;
  ipAddress?: string | null;
}): Promise<TenderResult<TenderRecord>> {
  await ConnectDb();
  if (!isValidTenderId(params.id)) return fail(404, "tenders.notFound");
  const companyId = oid(params.companyId);
  const loaded = await loadReviewable({ companyId, id: params.id, baseUpdatedAt: params.baseUpdatedAt });
  if (!loaded.ok) return loaded.failure;
  const { tender } = loaded;

  const applied = applyRowEdits({ current: tender.rows, snapshot: tender.rowsOriginal ?? [], edits: params.rows });
  if (!applied.ok) return fail(400, ROW_EDIT_FAILURE_KEYS[applied.code], "rows", { rowIds: applied.rowIds });

  const locked = await sentOfferGuard({ tender, changes: offerKey(tender.rows) !== offerKey(applied.rows), confirmed: Boolean(params.confirmSentChange), userId: params.userId, ipAddress: params.ipAddress });
  if (locked) return locked;
  const saved = await saveReviewedRows({ companyId, tender, rows: recomputeTenderRows(applied.rows) });
  if (!saved.success) return saved;
  await recordAuditLog({
    entityType: "tender",
    entityId: params.id,
    companyId: String(companyId),
    action: "rows_edited",
    performedBy: params.userId,
    oldValue: { rowCount: tender.rows.length },
    newValue: applied.summary,
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.userId, type: "updated" });
  return saved;
}

/** POST /api/tenders/[id]/reset-row: restores one source row from the extraction snapshot. */
export async function resetTenderRow(params: {
  companyId: IdLike;
  id: string;
  userId: string;
  rowId: string;
  ipAddress?: string | null;
}): Promise<TenderResult<TenderRecord>> {
  await ConnectDb();
  if (!isValidTenderId(params.id)) return fail(404, "tenders.notFound");
  const companyId = oid(params.companyId);
  const loaded = await loadReviewable({ companyId, id: params.id });
  if (!loaded.ok) return loaded.failure;
  const { tender } = loaded;

  const restored = resetRowFromSnapshot({ current: tender.rows, snapshot: tender.rowsOriginal ?? [], rowId: params.rowId });
  if (!restored) return fail(404, "tenders.review.rowNotFound", "rowId");

  const saved = await saveReviewedRows({ companyId, tender, rows: recomputeTenderRows(restored) });
  if (!saved.success) return saved;
  await recordAuditLog({
    entityType: "tender",
    entityId: params.id,
    companyId: String(companyId),
    action: "rows_edited",
    performedBy: params.userId,
    newValue: { resetRowId: params.rowId },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.userId, type: "updated" });
  return saved;
}

// ── validation → quote (M04/B5) ──────────────────────────────────────────────

/** Client report 28 Dec 2026: payment terms, schedule and retention chosen in the conversion window (absent = not asked). */
export type TenderConversionTerms = {
  paymentTerms?: string | null;
  paymentSchedule?: Array<{ label: string; percent: number; type?: PaymentStepType }>;
  retentionPercent?: number;
  retentionMonths?: number;
};

export type TenderQuoteDefaults = {
  /** Client report 27 Dec 2026: the company's default notes of a new quote, printed after the conditions of the document. */
  notes?: string | null;
  paymentTerms: string | null | undefined;
  validityDays: number | undefined;
  customFields?: Record<string, unknown>;
};

/** Validity of the offer: typed on the answer, else read in the document, else the answer's default (90 days). */
export function tenderValidityDays(pricing: TenderRecord["pricing"] | undefined, info: { validityDays?: number | null } | null | undefined): number | undefined {
  return (pricing?.updatedAt ? pricing.validityDays : undefined) ?? info?.validityDays ?? pricing?.validityDays ?? undefined;
}

/**
 * v3 I14: the quote terms a tender's document gives (validity, payment terms and schedule, planned dates, site
 * address, other conditions as notes); the company defaults fill what the document does not say.
 */
export function quoteTermsFromDocument(info: TenderDocumentInfo | null, defaults: TenderQuoteDefaults, answer?: Pick<TenderRecord, "pricing" | "response"> | null) {
  const documentNotes = info?.notes.filter(Boolean).join("\n").slice(0, 2000) || null;
  const notes = [documentNotes, defaults.notes?.trim()].filter(Boolean).join("\n\n") || null;
  const siteAddress = answer?.response?.siteLocation || info?.siteAddress || null;
  const plannedStart = answer?.response?.plannedStartDate ? answer.response.plannedStartDate.toISOString().slice(0, 10) : (info?.plannedStart ?? null);
  return {
    paymentTerms: info?.paymentTerms ?? defaults.paymentTerms,
    // Client list 23 Dec 2026 §2: the validity of the answer (90 days on its screen) goes to the quote, not the company's 30.
    validityDays: tenderValidityDays(answer?.pricing, info) ?? defaults.validityDays,
    ...(answer?.response?.projectReference ? { tenderReference: answer.response.projectReference } : {}),
    ...(answer?.response?.lot ? { tenderLot: answer.response.lot } : {}),
    // Client report 24 Dec 2026 P2-03: the lead time promised in the offer.
    ...(answer?.pricing?.leadTime?.trim() ? { leadTime: answer.pricing.leadTime.trim().slice(0, 300) } : {}),
    ...(notes ? { notes } : {}),
    // Typed on the tender first (site address, planned start), else what was read in the document.
    ...(siteAddress ? { siteAddress: siteAddress.slice(0, 300) } : {}),
    ...(plannedStart ? { plannedStartDate: plannedStart } : {}),
    ...(info?.plannedEnd && (!plannedStart || info.plannedEnd >= plannedStart) ? { plannedEndDate: info.plannedEnd } : {}),
    ...(info?.paymentSchedule.length ? { paymentSchedule: info.paymentSchedule } : {}),
  };
}

/**
 * Visible rows → quote lines, 1:1 in review order (prices in cents; empty price = 0, VAT = row or default).
 * v3 I15: sections and articles without a number get the "1, 1.1, 1.2" numbering shown in the review.
 * Client report 17 Dec 2026 B3/B4: lines keep the document's unit prices (no per-line discount); the document's
 * commercial discount becomes the quote's overall discount (globalDiscountPercent), so totals match to the cent.
 */
export function tenderRowsToQuoteLines(rows: readonly TenderRowRecord[], defaultVatRate: number) {
  const lines = tenderRowsToQuoteLinesOnly(rows, defaultVatRate);
  // Client report 18 Dec 2026 B3: the quote repeats the document's « options hors total » sum (25 495,36 € HT)
  // under the last option, the same figure as the import screen. Text only: it never enters the quote's total.
  const options = rows.filter((row) => !row.hidden && row.kind === "item" && row.option);
  if (options.length < 2) return lines;
  const optionsCents = options.reduce((sum, row) => {
    const price = row.unitPriceExcludingTax;
    if (typeof price !== "number") return sum;
    return sum + (typeof row.quantity === "number" ? Math.round(row.quantity * price) : price);
  }, 0);
  const lastOptionId = options[options.length - 1].rowId;
  const at = lines.findIndex((line) => line.sourceRowId === lastOptionId);
  if (at < 0) return lines;
  const level = lines[at].level;
  const summary = {
    name: `Total des options et variantes (${options.length}) : ${euros(optionsCents)} HT (non comprises dans le total)`,
    kind: "note" as const,
    number: null,
    level,
    unit: null,
    sourceRowId: null,
    quantity: 0,
    unitPriceExcludingTax: 0,
    baseUnitPriceExcludingTax: 0,
    discountPercentage: 0,
    vatRate: 0,
  };
  return [...lines.slice(0, at + 1), summary, ...lines.slice(at + 1)];
}

/** Client spec 21 Dec 2026 §2.4: a mark-up of the answer (percentage > 0) applied to every priced article. */
export function applyMarkUp<T extends { kind: string; unitPriceExcludingTax: number; baseUnitPriceExcludingTax: number }>(lines: T[], percent: number): T[] {
  if (!(percent > 0)) return lines;
  return lines.map((line) => {
    if (line.kind !== "item" || !line.unitPriceExcludingTax) return line;
    const price = Math.round((line.unitPriceExcludingTax * (100 + percent)) / 100);
    return { ...line, unitPriceExcludingTax: price, baseUnitPriceExcludingTax: price };
  });
}

function tenderRowsToQuoteLinesOnly(rows: readonly TenderRowRecord[], defaultVatRate: number) {
  const numbers = autoNumbers(rows);
  return rows
    // Client spec 21 Dec 2026 §2.3: « À reporter » / « Report » / « TOTAL » of the bordereau are never quote lines.
    .filter((row) => !row.hidden && !(row.kind === "subtotal" && row.subtotalKind))
    .map((row) => {
      const number = row.number ?? numbers.get(row.rowId) ?? null;
      if (row.kind === "item" && row.option) {
        // Client report B3: an option / variant is shown on the quote with its price, outside the total.
        return { name: optionLineText(row).slice(0, 4000), kind: "note" as const, number, level: row.level, unit: null, sourceRowId: row.rowId, quantity: 0, unitPriceExcludingTax: 0, baseUnitPriceExcludingTax: 0, discountPercentage: 0, vatRate: 0 };
      }
      const item = row.kind === "item";
      // Client report 18 Dec 2026 B3: a « PM » / « Inclus » line is an article at 0 € that keeps its mention.
      const mention = item && (row.mention === "pm" || row.mention === "included") && !(row.unitPriceExcludingTax ?? 0) ? row.mention : null;
      const base = item && !mention ? Math.max(0, row.unitPriceExcludingTax ?? 0) : 0;
      return {
        name: row.description,
        kind: row.kind,
        number,
        level: row.level,
        unit: row.unit,
        sourceRowId: row.rowId,
        quantity: item ? (mention && !(typeof row.quantity === "number" && row.quantity > 0) ? 1 : (row.quantity ?? 0)) : 0,
        unitPriceExcludingTax: base,
        baseUnitPriceExcludingTax: base,
        discountPercentage: 0,
        vatRate: item ? (row.vatRate ?? defaultVatRate) : 0,
        ...(mention ? { mention } : {}),
      };
    });
}

// The narrow no-break space Intl uses in fr-FR is missing from the PDF fonts (it prints "26/880,00 €"): plain spaces.
const plainSpaces = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
const euros = (cents: number) => plainSpaces(new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100));
const quantityText = (value: number) => plainSpaces(new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 }).format(value));

/** "Option : … — 420 m² × 64,00 € = 26 880,00 € HT (non comprise dans le total)". */
export function optionLineText(row: Pick<TenderRowRecord, "description" | "quantity" | "unit" | "unitPriceExcludingTax"> & { variant?: boolean }): string {
  const price = row.unitPriceExcludingTax;
  const quantity = row.quantity;
  const amount =
    typeof price === "number" && typeof quantity === "number"
      ? ` — ${quantityText(quantity)}${row.unit ? ` ${row.unit}` : ""} × ${euros(price)} = ${euros(Math.round(quantity * price))} HT`
      : typeof price === "number"
        ? ` — ${euros(price)} HT`
        : "";
  // Client spec 21 Dec 2026 §2.4: a « Variante » says so on the quote.
  const label = row.variant && !/^variante\b/i.test(row.description.trim()) ? `Variante : ${row.description}` : row.description;
  return `${label}${amount} (non comprise dans le total)`;
}

/** Client report B3: the document's discount as a percentage (« Remise 3 % », or its amount over the gross total). */
export function documentDiscountPercent(info: TenderDocumentInfo | null | undefined): number | null {
  const totals = info?.totals;
  if (!totals) return null;
  if (typeof totals.discountPercent === "number" && totals.discountPercent > 0) return totals.discountPercent;
  if (typeof totals.discountAmount === "number" && totals.discountAmount > 0 && typeof totals.beforeDiscount === "number" && totals.beforeDiscount > 0) {
    return Math.round((totals.discountAmount / totals.beforeDiscount) * 100000) / 1000;
  }
  return null;
}

/**
 * Client report 24 Dec 2026 P2-03: the general contractor is who sent the tender: the linked contact, else what was
 * typed about the sender. null when nothing is known.
 */
async function generalContractorOf(tender: TenderRecord, scope: TenantScope): Promise<GeneralContractorRecord | null> {
  const response = tender.response ?? null;
  if (!response) return null;
  const linked = response.senderClientId
    ? await Client.findOne(scopedFilter(scope, "user", { _id: response.senderClientId })).select("companyName fullName email phone").lean<{ companyName?: string | null; fullName?: string | null; email?: string | null; phone?: string | null } | null>()
    : null;
  const name = linked?.companyName || linked?.fullName || response.senderName || response.contact?.name || response.senderEmail || null;
  if (!name) return null;
  return {
    clientId: response.senderClientId ?? null,
    name: name.slice(0, 200),
    contactName: response.contact?.name ?? null,
    email: response.senderEmail ?? linked?.email ?? response.contact?.email ?? null,
    phone: response.senderPhone ?? linked?.phone ?? response.contact?.phone ?? null,
  };
}

/**
 * POST /api/tenders/[id]/validate: creates a DRAFT quote (accepted at once when the offer already was, unless `asDraft`) through the regular quote path (numbering, totals,
 * workflow entry), links it to the tender (and to the project when given), and marks the tender validated.
 * The tender is claimed first (status review → validated at the reviewed updatedAt), so two concurrent calls
 * create one quote; a failed quote creation releases the claim. Already validated → 409 with the quoteId.
 */
export async function validateTender(params: {
  companyId: IdLike;
  scope: TenantScope;
  id: string;
  userId: string;
  input: { clientId: string; date?: Date; defaultVatRate: number; title?: string | null; projectId?: string | null; billToClientId?: string | null; terms?: TenderConversionTerms; asDraft?: boolean };
  quoteDefaults: TenderQuoteDefaults;
  ipAddress?: string | null;
}): Promise<TenderResult<{ tender: TenderRecord; quote: { _id: string; quoteNumber: string } }>> {
  await ConnectDb();
  if (!isValidTenderId(params.id)) return fail(404, "tenders.notFound");
  const companyId = oid(params.companyId);
  const tender = await getTender({ companyId, id: params.id });
  if (!tender) return fail(404, "tenders.notFound");
  if (tender.status === "validated") return fail(409, "tenders.review.alreadyValidated", undefined, { quoteId: tender.quoteId ? String(tender.quoteId) : null });
  if (tender.status !== "review") return fail(409, "tenders.review.notEditable", undefined, { status: tender.status, quoteId: null });

  // v3 I24: a tender without any article, or with alerts nobody checked, does not become a quote.
  if (!tender.rows.some((row) => !row.hidden && row.kind === "item")) return fail(400, "tenders.review.noItems", "rows");
  const missing = itemsMissingQuantity(tender.rows);
  if (missing.length > 0) return fail(400, "tenders.review.missingQuantities", "rows", { rowIds: missing });
  const unchecked = rowsToCheck(tender.rows);
  if (unchecked.length > 0) return fail(400, "tenders.review.rowsToCheck", "rows", { rowIds: unchecked });
  // Client spec 21 Dec 2026 §2.4 / §2.5: the global percentage of the answer goes with the prices to the quote — a
  // discount (negative) becomes its overall discount, a mark-up (positive) is in the unit prices.
  const adjustment = Number(tender.pricing?.adjustmentPercent ?? 0);
  const lines = applyMarkUp(tenderRowsToQuoteLines(tender.rows, params.input.defaultVatRate), adjustment > 0 ? adjustment : 0);
  // Client report 17 Dec 2026 B3/B4: the document's commercial discount is the quote's overall discount.
  const discount = adjustment < 0 ? -adjustment : documentDiscountPercent(tender.documentInfo ?? null);
  const globalDiscountPercent = discount !== null && discount > 0 && discount < 100 ? Math.round(discount * 100) / 100 : 0;
  if (lines.length === 0) return fail(400, "tenders.review.noLines", "rows");

  const clientId = oid(params.input.clientId);
  if (!(await Client.exists(scopedFilter(params.scope, "user", { _id: clientId })))) return fail(404, "tenders.review.clientNotFound", "clientId");
  let projectId: ObjectIdT | null = null;
  if (params.input.projectId) {
    const project = await Project.findOne({ _id: oid(params.input.projectId), companyId, deletedAt: null })
      .select("_id clientId")
      .lean<{ _id: ObjectIdT; clientId?: ObjectIdT | null } | null>();
    if (!project) return fail(404, "tenders.review.projectNotFound", "projectId");
    if (project.clientId && String(project.clientId) !== String(clientId)) return fail(400, "tenders.clientMismatch", "clientId");
    projectId = project._id;
  }

  const chosenTerms = Object.fromEntries(Object.entries(params.input.terms ?? {}).filter(([, value]) => value !== undefined));
  const parsed = createQuoteSchema.safeParse({
    clientId: params.input.clientId,
    date: params.input.date,
    subject: (params.input.title ?? tender.documentInfo?.subject ?? tender.title).slice(0, 200),
    lineItems: lines,
    globalDiscountPercent,
    ...quoteTermsFromDocument(tender.documentInfo ?? null, params.quoteDefaults, tender),
    // Client report 28 Dec 2026: the terms of the conversion window win over what the document says.
    ...chosenTerms,
    // Client report 17 Dec 2026 B3/B4: « Facturer à » (the syndic of a copropriété), chosen in the dialog.
    ...(params.input.billToClientId && params.input.billToClientId !== params.input.clientId ? { billToClientId: params.input.billToClientId } : {}),
  });
  if (!parsed.success) return fail(400, "tenders.review.linesInvalid", "rows");

  // Claim: only the reviewed version (same updatedAt) of a tender still in review becomes "validated".
  const now = new Date();
  const claimed = await TenderDocument.updateOne(
    { _id: tender._id, companyId, deletedAt: null, status: "review", updatedAt: tender.updatedAt },
    { $set: { status: "validated", validatedAt: now, validatedBy: oid(params.userId) } }
  );
  if (claimed.modifiedCount !== 1) {
    const latest = await getTender({ companyId, id: params.id });
    if (latest?.status === "validated") return fail(409, "tenders.review.alreadyValidated", undefined, { quoteId: latest.quoteId ? String(latest.quoteId) : null });
    return fail(409, "tenders.review.conflict", undefined, { updatedAt: latest?.updatedAt ?? null });
  }
  const release = () =>
    TenderDocument.updateOne(
      { _id: tender._id, companyId, status: "validated", quoteId: null },
      { $set: { status: "review", validatedAt: null, validatedBy: null } },
      { timestamps: false }
    );

  let created: Awaited<ReturnType<typeof createQuote>>;
  try {
    const payload = params.quoteDefaults.customFields ? { ...parsed.data, customFields: params.quoteDefaults.customFields } : parsed.data;
    created = await createQuote(params.userId, payload, params.scope, String(companyId), {
      tenderDocumentId: tender._id,
      projectId,
      generalContractor: await generalContractorOf(tender, params.scope),
      acceptedAt: tender.responseStatus === "accepted" && !params.input.asDraft ? (tender.acceptance?.date ?? now) : null,
    });
  } catch (error) {
    await release();
    throw error;
  }
  if (created.kind !== "ok") {
    await release();
    return fail(404, "tenders.review.clientNotFound", "clientId");
  }
  const quoteId = oid(created.quote._id);

  const updated = await TenderDocument.findOneAndUpdate(
    { _id: tender._id, companyId },
    { $set: { quoteId, clientId, ...(projectId ? { projectId } : {}) } },
    { returnDocument: "after" }
  )
    .select("-rowsOriginal")
    .lean<TenderRecord | null>();

  if (projectId) {
    const contractor = await generalContractorOf(tender, params.scope);
    if (contractor) await Project.updateOne({ _id: projectId, companyId, generalContractor: null }, { $set: { generalContractor: contractor } });
    for (const file of await answerFilesToFile(tender)) await createLinkedDocument({ companyId, userId: params.userId, projectId, clientId, name: file.fileName, category: "plan", file, ipAddress: params.ipAddress });
    // Client report 28 Dec 2026 BUG-09: the datasheets of the positions, under « Fiches techniques ».
    await fileTenderDatasheets({ companyId, userId: params.userId, projectId, clientId, attachments: tender.response?.attachments, rows: tender.rows, categoryId: await datasheetCategoryId(companyId), ipAddress: params.ipAddress });
    await createLinkedDocument({
      companyId,
      userId: params.userId,
      projectId,
      clientId,
      name: tender.title,
      category: "tender_original",
      file: {
        storageKey: tender.original.storageKey,
        fileName: tender.original.fileName,
        mimeType: tender.original.mimeType,
        size: tender.original.sizeBytes,
        sha256: tender.original.sha256,
      },
      ipAddress: params.ipAddress,
    });
  }

  await recordAuditLog({
    entityType: "tender",
    entityId: params.id,
    companyId: String(companyId),
    action: "validated",
    performedBy: params.userId,
    oldValue: { status: "review" },
    newValue: { status: "validated", quoteId: String(quoteId), quoteNumber: created.quote.quoteNumber, lineCount: lines.length, projectId: projectId ? String(projectId) : null },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.userId, type: "updated" });
  return { success: true, data: { tender: (updated ?? tender) as TenderRecord, quote: { _id: String(quoteId), quoteNumber: created.quote.quoteNumber } } };
}
