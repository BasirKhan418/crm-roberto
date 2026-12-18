/**
 * M03/B5: secure share links. companyId first for company routes; public routes resolve the link (and so the
 * company) from the token hash only (00-GROUND-RULES §3.9). Raw tokens are never stored nor logged.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import ShareLink from "@/db/models/ShareLink";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { findVisibleDocument, type DocumentAccess, type DocumentRow, type DocumentVersionRow } from "@/db/repository/document";
import { resolvedFeatureFlagsOf } from "@/lib/modules/entitlements";
import { createI18nKey, formatInvoiceDisplayNumber } from "@/lib/i18n/messages";
import { generateShareToken, hashShareToken, isShareTokenShape, shareLinkStatus, type ShareLinkStatus, type ShareResourceType } from "@/lib/share/token";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { CreateShareLinkInput, ShareLinkListQuery } from "@/validators/share.schema";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type ShareResult<T> = { success: true; data: T } | Failure;

export type ShareLinkRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  resourceType: ShareResourceType;
  resourceId: ObjectIdT;
  documentVersionId?: ObjectIdT | null;
  tokenHash: string;
  expiresAt: Date;
  revokedAt?: Date | null;
  revokedBy?: ObjectIdT | null;
  maxDownloads?: number | null;
  downloadCount: number;
  lastAccessAt?: Date | null;
  createdBy: ObjectIdT;
  recipientNote?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
};

/** What company users see of a link: never the token nor its hash. */
export type ShareLinkView = Omit<ShareLinkRow, "tokenHash"> & { status: ShareLinkStatus; createdByName: string | null };

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

async function toViews(companyId: ObjectIdT, rows: ShareLinkRow[]): Promise<ShareLinkView[]> {
  const userIds = [...new Set(rows.map((row) => String(row.createdBy)))].map(oid);
  const users = userIds.length ? await User.find({ _id: { $in: userIds }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>() : [];
  const names = new Map(users.map((user) => [String(user._id), user.name ?? ""]));
  const now = new Date();
  return rows.map(({ tokenHash: _hash, ...rest }) => {
    void _hash;
    return { ...rest, status: shareLinkStatus(rest, now), createdByName: names.get(String(rest.createdBy)) ?? null };
  });
}

// ── resources ────────────────────────────────────────────────────────────────

type DocumentResource = { kind: "document_version"; document: DocumentRow; version: DocumentVersionRow; fileName: string; mimeType: string; size: number };
type PdfResource = { kind: "quote_pdf" | "invoice_pdf"; recordId: ObjectIdT; fileName: string; mimeType: "application/pdf"; size: null };
export type ShareResource = DocumentResource | PdfResource;

/** The shared record, checked inside the company (and, for documents, the caller's project visibility when given). */
async function loadResource(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  resourceType: ShareResourceType;
  resourceId: string;
  documentVersionId?: string | null;
  documentAccess?: DocumentAccess;
  locale?: "en" | "fr";
}): Promise<ShareResource | null> {
  if (!isValidId(params.resourceId)) return null;
  if (params.resourceType === "document_version") {
    if (!isValidId(params.documentVersionId)) return null;
    const document = params.documentAccess
      ? await findVisibleDocument({ companyId: params.companyId, access: params.documentAccess, id: params.resourceId })
      : await DocumentModel.findOne({ _id: oid(params.resourceId), companyId: params.companyId, deletedAt: null }).lean<DocumentRow | null>();
    const version = document?.versions.find((entry) => String(entry._id) === String(params.documentVersionId).toLowerCase());
    if (!document || !version) return null;
    return { kind: "document_version", document, version, fileName: version.fileName, mimeType: version.mimeType, size: version.size };
  }
  if (params.resourceType === "quote_pdf") {
    const quote = await Quote.findOne(scopedFilter(params.scope, "user", { _id: oid(params.resourceId) })).select("_id quoteNumber").lean<{ _id: ObjectIdT; quoteNumber?: string } | null>();
    if (!quote) return null;
    return { kind: "quote_pdf", recordId: quote._id, fileName: `${quote.quoteNumber ?? "quote"}.pdf`, mimeType: "application/pdf", size: null };
  }
  const invoice = await Invoice.findOne(scopedFilter(params.scope, "userId", { _id: oid(params.resourceId) })).select("_id invoiceNumber status").lean<{ _id: ObjectIdT; invoiceNumber?: string; status?: string } | null>();
  // Client report 18 Dec 2026 (I8): a draft is not an invoice yet; it is never shared (nor served by an old link).
  if (!invoice || invoice.status === "draft") return null;
  const number = invoice.invoiceNumber ? formatInvoiceDisplayNumber(params.locale ?? "fr", invoice.invoiceNumber) : "invoice";
  return { kind: "invoice_pdf", recordId: invoice._id, fileName: `${number}.pdf`, mimeType: "application/pdf", size: null };
}

// ── company routes ───────────────────────────────────────────────────────────

export async function createShareLink(params: {
  companyId: IdLike;
  scope: TenantScope;
  documentAccess: DocumentAccess;
  userId: string;
  input: CreateShareLinkInput;
  ipAddress?: string | null;
}): Promise<ShareResult<{ link: ShareLinkView; token: string }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  const resource = await loadResource({
    companyId,
    scope: params.scope,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    documentVersionId: input.documentVersionId ?? null,
    documentAccess: params.documentAccess,
  });
  if (!resource) return fail(404, "share.resourceNotFound");

  const token = generateShareToken();
  const expiresAt = new Date(Date.now() + input.expiresInHours * 60 * 60 * 1000);
  const created = (
    await ShareLink.create({
      companyId,
      resourceType: input.resourceType,
      resourceId: oid(input.resourceId),
      documentVersionId: input.resourceType === "document_version" ? oid(input.documentVersionId as string) : null,
      tokenHash: hashShareToken(token),
      expiresAt,
      maxDownloads: input.maxDownloads ?? null,
      downloadCount: 0,
      createdBy: oid(params.userId),
      recipientNote: input.recipientNote ?? null,
    })
  ).toObject() as ShareLinkRow;
  await recordAuditLog({
    entityType: "shareLink",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "shared",
    performedBy: params.userId,
    newValue: { resourceType: created.resourceType, resourceId: String(created.resourceId), documentVersionId: created.documentVersionId ? String(created.documentVersionId) : null, expiresAt: expiresAt.toISOString(), maxDownloads: created.maxDownloads ?? null },
    ipAddress: params.ipAddress,
  });
  const [link] = await toViews(companyId, [created]);
  return { success: true, data: { link, token } };
}

/** The link of the company (any status) or null; used by the [id] routes to check the resource permission. */
export async function findCompanyShareLink(params: { companyId: IdLike; id: string }): Promise<ShareLinkRow | null> {
  if (!isValidId(params.id)) return null;
  await ConnectDb();
  return ShareLink.findOne({ _id: oid(params.id), companyId: oid(params.companyId) }).lean<ShareLinkRow | null>();
}

export async function listShareLinks(params: {
  companyId: IdLike;
  scope: TenantScope;
  documentAccess: DocumentAccess;
  query: ShareLinkListQuery;
}): Promise<{ items: ShareLinkView[]; pagination: PaginationMeta } | null> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const query = params.query;
  // The resource must still be visible to the caller (a document of an invisible project → 404).
  if (query.resourceType === "document_version") {
    if (!(await findVisibleDocument({ companyId, access: params.documentAccess, id: query.resourceId }))) return null;
  } else if (!(await loadResource({ companyId, scope: params.scope, resourceType: query.resourceType, resourceId: query.resourceId }))) {
    return null;
  }
  const filter = { companyId, resourceType: query.resourceType, resourceId: oid(query.resourceId) };
  const [rows, total] = await Promise.all([
    ShareLink.find(filter).sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean<ShareLinkRow[]>(),
    ShareLink.countDocuments(filter),
  ]);
  return { items: await toViews(companyId, rows), pagination: buildPagination(query.page, query.limit, total) };
}

/** Revokes immediately (idempotent: an already revoked link answers 200 unchanged). */
export async function revokeShareLink(params: { companyId: IdLike; link: ShareLinkRow; userId: string; ipAddress?: string | null }): Promise<ShareLinkView> {
  const companyId = oid(params.companyId);
  let row = params.link;
  if (!row.revokedAt) {
    const updated = await ShareLink.findOneAndUpdate(
      { _id: row._id, companyId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedBy: oid(params.userId) } },
      { returnDocument: "after" }
    ).lean<ShareLinkRow | null>();
    if (updated) {
      row = updated;
      await recordAuditLog({
        entityType: "shareLink",
        entityId: String(row._id),
        companyId: String(companyId),
        action: "revoked",
        performedBy: params.userId,
        oldValue: { status: "active" },
        newValue: { revokedAt: (row.revokedAt as Date).toISOString() },
        ipAddress: params.ipAddress,
      });
    } else {
      row = (await ShareLink.findOne({ _id: row._id, companyId }).lean<ShareLinkRow | null>()) ?? row;
    }
  }
  const [view] = await toViews(companyId, [row]);
  return view;
}

/** Recipients + send event are audited; the token must match the stored hash and the link must be active. */
export async function prepareShareEmail(params: {
  companyId: IdLike;
  scope: TenantScope;
  link: ShareLinkRow;
  token: string;
  locale: "en" | "fr";
}): Promise<ShareResult<{ fileName: string; companyName: string }>> {
  if (!isShareTokenShape(params.token) || hashShareToken(params.token) !== params.link.tokenHash) return fail(400, "share.tokenMismatch", "token");
  if (shareLinkStatus(params.link) !== "active") return fail(409, "share.linkInactive");
  const companyId = oid(params.companyId);
  const resource = await loadResource({
    companyId,
    scope: params.scope,
    resourceType: params.link.resourceType,
    resourceId: String(params.link.resourceId),
    documentVersionId: params.link.documentVersionId ? String(params.link.documentVersionId) : null,
    locale: params.locale,
  });
  if (!resource) return fail(404, "share.resourceNotFound");
  const company = await Company.findOne({ _id: companyId }).select("name").lean<{ name?: string } | null>();
  return { success: true, data: { fileName: resource.fileName, companyName: company?.name ?? "" } };
}

export async function recordShareEmailed(params: { companyId: IdLike; link: ShareLinkRow; userId: string; recipients: string[]; ipAddress?: string | null }) {
  await recordAuditLog({
    entityType: "shareLink",
    entityId: String(params.link._id),
    companyId: String(params.companyId),
    action: "emailed",
    performedBy: params.userId,
    newValue: { recipients: params.recipients },
    ipAddress: params.ipAddress,
  });
}

// ── public routes ────────────────────────────────────────────────────────────

export type PublicShare = { link: ShareLinkRow; companyName: string; resource: ShareResource; scope: TenantScope };

/**
 * Token → active link → active company with the Business Center on → existing resource. Anything else → null (404).
 * The company comes from the link record only.
 */
export async function resolvePublicShare(params: { token: string; scopeLoader: (companyId: ObjectIdT) => Promise<TenantScope>; locale?: "en" | "fr" }): Promise<PublicShare | null> {
  if (!isShareTokenShape(params.token)) return null;
  await ConnectDb();
  const link = await ShareLink.findOne({ tokenHash: hashShareToken(params.token) }).lean<ShareLinkRow | null>();
  if (!link || shareLinkStatus(link) !== "active") return null;
  const company = await Company.findOne({ _id: link.companyId })
    .select("name status deletedAt featureFlags")
    .lean<{ _id: ObjectIdT; name?: string; status?: string; deletedAt?: Date | null; featureFlags?: Record<string, boolean> } | null>();
  if (!company || company.deletedAt || (company.status ?? "active") !== "active") return null;
  // M09-D12: Business Center from the entitlements (legacy flags when the company has no subscription).
  const resolved = await resolvedFeatureFlagsOf(company);
  if (!resolved || resolved.suspended || !resolved.featureFlags.businessCenter) return null;
  const scope = await params.scopeLoader(link.companyId);
  const resource = await loadResource({
    companyId: link.companyId,
    scope,
    resourceType: link.resourceType,
    resourceId: String(link.resourceId),
    documentVersionId: link.documentVersionId ? String(link.documentVersionId) : null,
    locale: params.locale,
  });
  if (!resource) return null;
  return { link, companyName: company.name ?? "", resource, scope };
}

/**
 * Counts one download atomically: the update only matches while the link is active and under maxDownloads, so N
 * parallel downloads of a link with maxDownloads = k succeed exactly k times.
 */
export async function consumeShareDownload(link: ShareLinkRow, now: Date = new Date()): Promise<boolean> {
  const updated = await ShareLink.findOneAndUpdate(
    {
      _id: link._id,
      revokedAt: null,
      expiresAt: { $gt: now },
      $or: [{ maxDownloads: null }, { $expr: { $lt: ["$downloadCount", "$maxDownloads"] } }],
    },
    { $inc: { downloadCount: 1 }, $set: { lastAccessAt: now } },
    { returnDocument: "after" }
  ).lean<ShareLinkRow | null>();
  return Boolean(updated);
}

/** Every public access is audited (performedBy = the link's creator, source "system", with the visitor's IP / UA). */
export async function recordShareAccess(params: { link: ShareLinkRow; event: "metadata" | "download"; ipAddress?: string | null; userAgent?: string | null }) {
  await Promise.all([
    recordAuditLog({
      entityType: "shareLink",
      entityId: String(params.link._id),
      companyId: String(params.link.companyId),
      action: "accessed",
      performedBy: String(params.link.createdBy),
      newValue: { event: params.event, userAgent: (params.userAgent ?? "").slice(0, 300) || null },
      ipAddress: params.ipAddress,
      source: "system",
    }),
    params.event === "metadata" ? ShareLink.updateOne({ _id: params.link._id }, { $set: { lastAccessAt: new Date() } }) : Promise.resolve(),
  ]);
}
