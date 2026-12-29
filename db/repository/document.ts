/**
 * M03/B4: Business Center documents (append-only versions in private storage). companyId first, always.
 * Visibility (M03-D28): a document linked to a project follows the project visibility (M03-D7); documents
 * without a project are visible to everyone with documents:view. Legacy ClientAttachments are listed read-only
 * (source "client_attachment") when the caller also has clients:view.
 */
import { createHash } from "crypto";
import type { Readable } from "stream";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import ClientAttachment from "@/db/models/ClientAttachment";
import DocumentModel from "@/db/models/Document";
import Project from "@/db/models/Project";
import Supplier from "@/db/models/Supplier";
import User from "@/db/models/User";
import { recordAuditLog, recordEntityFieldDiff } from "@/db/repository/audit";
import { areaMatch, categoriesOfCompany, categoryCondition, effectiveCategoryId, resolveDocumentCategory } from "@/db/repository/document-category";
import { projectVisibilityFilter, type ProjectAccess } from "@/db/repository/project";
import { emitActivityChanged } from "@/lib/activity-events";
import { escapeRegex } from "@/lib/custom-fields/values";
import { DOCUMENT_HASH_MAX_BYTES, MAX_DOCUMENT_VERSIONS, fileNameFromStorageKey, guessDocumentMimeType, type AdminDocumentType, type DocumentCategory } from "@/lib/documents/constants";
import { createI18nKey } from "@/lib/i18n/messages";
import { projectReadOnlyFailure, projectWriteFailure } from "@/lib/projects/write-guard";
import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey, isCompanyStorageKey, type StorageArea } from "@/lib/storage/keys";
import { validateUpload } from "@/lib/storage/limits";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type {
  AddDocumentVersionInput,
  CreateDocumentInput,
  DocumentListQuery,
  DocumentUploadUrlInput,
  UpdateDocumentInput,
} from "@/validators/document.schema";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type DocumentResult<T> = { success: true; data: T } | Failure;

export type DocumentAccess = {
  userId: string;
  role: string;
  /** Project visibility of the caller (projects:manage + role). */
  project: ProjectAccess;
  /** clients:view: legacy client attachments are listed. */
  canViewClients: boolean;
};

export type DocumentVersionRow = {
  _id: ObjectIdT;
  version: number;
  storageKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  sha256?: string | null;
  uploadedBy: ObjectIdT;
  uploadedAt: Date;
  note?: string | null;
};

export type DocumentRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  name: string;
  category: DocumentCategory;
  categoryId?: ObjectIdT | null;
  projectId?: ObjectIdT | null;
  clientId?: ObjectIdT | null;
  supplierId?: ObjectIdT | null;
  versions: DocumentVersionRow[];
  currentVersion: number;
  tags: string[];
  /** M07/B6: archived signed document (completion report / amendment): no version, edit or delete (409). */
  immutable?: boolean;
  /** Client spec 21 Dec 2026 §2.6: company administrative document and its expiry date. */
  adminType?: AdminDocumentType | null;
  expiresAt?: Date | null;
  expiryReminders?: string[];
  /** Client report 28 Dec 2026 BUG-10: see db/models/Document.ts. */
  originKey?: string | null;
  createdBy: ObjectIdT;
  updatedBy?: ObjectIdT | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type Label = { _id: string; label: string };
type NameRow = { _id: ObjectIdT; name?: string; fullName?: string; companyName?: string; number?: string };

/** Detail view: versions carry the uploader's name; storage keys are never returned. */
export type DocumentView = Omit<DocumentRow, "deletedAt" | "versions" | "categoryId" | "originKey"> & {
  categoryId: string | null;
  source: "document";
  versions: Array<Omit<DocumentVersionRow, "storageKey"> & { uploadedByName: string | null; downloadUrl: string }>;
  project: Label | null;
  client: Label | null;
  supplier: Label | null;
  createdByName: string | null;
};

/** List row (documents and legacy client attachments share this shape). */
export type DocumentListItem = {
  _id: string;
  source: "document" | "client_attachment";
  name: string;
  category: DocumentCategory;
  /** Client spec 21 Dec 2026 §3.7: the company category shown (own or by the legacy category); null = « Autres ». */
  categoryId: string | null;
  projectId: string | null;
  clientId: string | null;
  supplierId: string | null;
  currentVersion: number;
  versionCount: number;
  fileName: string | null;
  mimeType: string | null;
  size: number | null;
  updatedAt: string | null;
  createdAt: string | null;
  updatedBy: { _id: string; name: string } | null;
  project: Label | null;
  client: Label | null;
  supplier: Label | null;
  readOnly: boolean;
  downloadUrl: string | null;
  /** Client spec 21 Dec 2026 §2.6. */
  adminType: AdminDocumentType | null;
  expiresAt: string | null;
};

/** M07/B6: archived signed documents (Document.immutable) refuse every change through the document routes. */
const IMMUTABLE_KEY = "completion.documentImmutable";
const VERSION_CONFLICT_KEY = "documents.versionConflict";
const MUTABLE = { immutable: { $ne: true } } as const;

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

const versionDownloadUrl = (documentId: unknown, versionId: unknown) => `/api/documents/${String(documentId)}/versions/${String(versionId)}/download`;

// ── visibility ───────────────────────────────────────────────────────────────

/**
 * null = every document; otherwise documents without a project or in a project the caller can see.
 * Restricted users see few projects (team / supervisor / creator), so their ids are loaded once.
 */
export async function projectScopeCondition(companyId: ObjectIdT, access: DocumentAccess): Promise<Record<string, unknown> | null> {
  const visibility = projectVisibilityFilter(access.project);
  if (!visibility) return null;
  const visible = await Project.find({ companyId, deletedAt: null, $and: [visibility] }).select("_id").lean<Array<{ _id: ObjectIdT }>>();
  return { $or: [{ projectId: null }, { projectId: { $in: visible.map((row) => row._id) } }] };
}

export async function findVisibleDocument(params: { companyId: IdLike; access: DocumentAccess; id: string }): Promise<DocumentRow | null> {
  if (!isValidId(params.id)) return null;
  await ConnectDb();
  const companyId = oid(params.companyId);
  const filter: Record<string, unknown> = { _id: oid(params.id), companyId, deletedAt: null };
  const scope = await projectScopeCondition(companyId, params.access);
  if (scope) filter.$and = [scope];
  return DocumentModel.findOne(filter).lean<DocumentRow | null>();
}

// ── references ───────────────────────────────────────────────────────────────

type ResolvedRefs = { projectId: ObjectIdT | null; clientId: ObjectIdT | null; supplierId: ObjectIdT | null };

/**
 * projectId must be a visible project of the company, clientId / supplierId records of the company. With a project
 * and no client, the client is taken from the project; a client that differs from the project's → 400 (M03-D30).
 */
async function resolveReferences(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  access: DocumentAccess;
  projectId?: string | null;
  clientId?: string | null;
  supplierId?: string | null;
}): Promise<{ ok: true; refs: ResolvedRefs } | { ok: false; failure: Failure }> {
  let projectClientId: ObjectIdT | null = null;
  if (params.projectId) {
    const filter: Record<string, unknown> = { _id: oid(params.projectId), companyId: params.companyId, deletedAt: null };
    const visibility = projectVisibilityFilter(params.access.project);
    if (visibility) filter.$and = [visibility];
    const project = await Project.findOne(filter).select("_id clientId status").lean<{ _id: ObjectIdT; clientId: ObjectIdT; status?: string | null } | null>();
    if (!project) return { ok: false, failure: fail(400, "documents.invalidReference", "projectId") };
    // Client report 18 Dec 2026 I4: no new document on a cancelled or closed project (shared guard). The documents the
    // application files itself (signed reports…) go through createLinkedDocument and are not concerned.
    const readOnly = projectReadOnlyFailure(project, "write", "projectId");
    if (readOnly) return { ok: false, failure: readOnly };
    projectClientId = project.clientId ?? null;
  }
  if (params.clientId) {
    if (!(await Client.exists(scopedFilter(params.scope, "user", { _id: oid(params.clientId) })))) {
      return { ok: false, failure: fail(400, "documents.invalidReference", "clientId") };
    }
    if (projectClientId && String(projectClientId) !== params.clientId) {
      return { ok: false, failure: fail(400, "documents.clientMismatch", "clientId") };
    }
  }
  if (params.supplierId && !(await Supplier.exists(scopedFilter(params.scope, "user", { _id: oid(params.supplierId) })))) {
    return { ok: false, failure: fail(400, "documents.invalidReference", "supplierId") };
  }
  return {
    ok: true,
    refs: {
      projectId: params.projectId ? oid(params.projectId) : null,
      clientId: params.clientId ? oid(params.clientId) : projectClientId,
      supplierId: params.supplierId ? oid(params.supplierId) : null,
    },
  };
}

// ── stored objects ───────────────────────────────────────────────────────────

export function guessMimeType(fileName: string): string | null {
  return guessDocumentMimeType(fileName);
}

/** Streams the object once: real size + sha256. Larger than the documents limit → "too_large" (stream destroyed). */
async function hashStream(stream: Readable): Promise<{ ok: true; size: number; sha256: string } | { ok: false }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > DOCUMENT_HASH_MAX_BYTES) {
      stream.destroy();
      return { ok: false };
    }
    hash.update(buffer);
  }
  return { ok: true, size, sha256: hash.digest("hex") };
}

export type StoredVersion = { storageKey: string; fileName: string; mimeType: string; size: number; sha256: string };

/**
 * The key must be one of the company's document keys (else 400), not yet used by another version (409), and the
 * object must exist in storage (else 400). Size and sha256 come from the stored bytes, never from the client.
 */
export async function inspectUploadedObject(params: {
  companyId: ObjectIdT;
  storageKey: string;
  fileName?: string;
  mimeType?: string;
  /** Another private area with the same checks (HR files). */
  area?: StorageArea;
}): Promise<{ ok: true; version: StoredVersion } | { ok: false; failure: Failure }> {
  const key = params.storageKey;
  const area = params.area ?? "documents";
  if (!isCompanyStorageKey({ companyId: params.companyId, key, area })) {
    return { ok: false, failure: fail(400, "documents.invalidStorageKey", "storageKey") };
  }
  if (await DocumentModel.exists({ companyId: params.companyId, "versions.storageKey": key })) {
    return { ok: false, failure: fail(409, "documents.storageKeyInUse", "storageKey") };
  }
  let stream: Readable;
  try {
    stream = await getStorageDriver().getObjectStream(key);
  } catch {
    return { ok: false, failure: fail(400, "documents.objectMissing", "storageKey") };
  }
  let hashed: Awaited<ReturnType<typeof hashStream>>;
  try {
    hashed = await hashStream(stream);
  } catch {
    return { ok: false, failure: fail(400, "documents.objectMissing", "storageKey") };
  }
  if (!hashed.ok) return { ok: false, failure: fail(400, "validation.fileTooLarge", "storageKey") };

  const fileName = (params.fileName ?? fileNameFromStorageKey(key)).trim() || "file";
  const mimeType = (params.mimeType ?? guessMimeType(fileName) ?? "").toLowerCase();
  const check = validateUpload({ area, contentType: mimeType, sizeBytes: hashed.size });
  if (!check.ok) return { ok: false, failure: { success: false, status: 400, message: check.message, field: check.reason === "content_type" ? "mimeType" : "storageKey" } };
  return { ok: true, version: { storageKey: key, fileName, mimeType, size: hashed.size, sha256: hashed.sha256 } };
}

// ── upload URL ───────────────────────────────────────────────────────────────

export async function prepareDocumentUpload(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: DocumentAccess;
  input: DocumentUploadUrlInput;
}): Promise<DocumentResult<{ uploadUrl: string; storageKey: string; expiresIn: number }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  const refs = await resolveReferences({ companyId, scope: params.scope, access: params.access, projectId: input.projectId, clientId: input.clientId, supplierId: input.supplierId });
  if (!refs.ok) return refs.failure;
  const check = validateUpload({ area: "documents", contentType: input.mimeType, sizeBytes: input.size });
  if (!check.ok) return { success: false, status: 400, message: check.message, field: check.reason === "content_type" ? "mimeType" : "size" };
  const storageKey = buildCompanyStorageKey({ companyId, area: "documents", fileName: input.fileName });
  const expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS;
  const uploadUrl = await getStorageDriver().presignPut({ key: storageKey, contentType: input.mimeType, expiresIn });
  return { success: true, data: { uploadUrl, storageKey, expiresIn } };
}

// ── create / versions ────────────────────────────────────────────────────────

export async function createDocument(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: DocumentAccess;
  input: CreateDocumentInput;
  /** Files made by the application only (fileGeneratedDocument). */
  originKey?: string | null;
  ipAddress?: string | null;
}): Promise<DocumentResult<DocumentView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  const refs = await resolveReferences({ companyId, scope: params.scope, access: params.access, projectId: input.projectId, clientId: input.clientId, supplierId: input.supplierId });
  if (!refs.ok) return refs.failure;
  // Client spec 21 Dec 2026 §3.7: a category of the document's area (company / site).
  const categoryRef = await resolveDocumentCategory(companyId, input.categoryId, refs.refs.projectId ? "project" : "company");
  if (!categoryRef.ok) return categoryRef.failure;
  const stored = await inspectUploadedObject({ companyId, storageKey: input.storageKey, fileName: input.fileName, mimeType: input.mimeType });
  if (!stored.ok) return stored.failure;

  const actor = oid(params.access.userId);
  const now = new Date();
  let created: DocumentRow;
  try {
    created = (
      await DocumentModel.create({
        companyId,
        name: input.name,
        category: input.category ?? "other",
        categoryId: categoryRef.id,
        ...refs.refs,
        versions: [{ version: 1, ...stored.version, uploadedBy: actor, uploadedAt: now, note: input.note ?? null }],
        currentVersion: 1,
        tags: [...new Set(input.tags ?? [])],
        adminType: input.adminType ?? null,
        expiresAt: input.expiresAt ? new Date(`${input.expiresAt}T00:00:00.000Z`) : null,
        ...(params.originKey ? { originKey: params.originKey } : {}),
        createdBy: actor,
        updatedBy: actor,
      })
    ).toObject() as DocumentRow;
  } catch (error) {
    // The same generated document was filed by another request at the same moment.
    if (params.originKey && (error as { code?: number } | null)?.code === 11000) return fail(409, VERSION_CONFLICT_KEY);
    throw error;
  }

  await recordAuditLog({
    entityType: "document",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.access.userId,
    newValue: { name: created.name, category: created.category, version: 1, fileName: stored.version.fileName, size: stored.version.size, sha256: stored.version.sha256 },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "created" });
  return { success: true, data: (await enrichDocument(companyId, params.scope, created)) as DocumentView };
}

export async function addDocumentVersion(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: DocumentAccess;
  id: string;
  input: AddDocumentVersionInput;
  ipAddress?: string | null;
}): Promise<DocumentResult<DocumentView>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleDocument(params);
  if (!existing) return fail(404, "documents.notFound");
  if (existing.immutable) return fail(409, IMMUTABLE_KEY);
  {
    // Client report 18 Dec 2026 I4: the documents of a cancelled / closed project are frozen (no version, change or deletion).
    const readOnly = await projectWriteFailure(companyId, existing.projectId);
    if (readOnly) return readOnly;
  }
  const count = existing.versions.length;
  if (count >= MAX_DOCUMENT_VERSIONS) return fail(409, "documents.tooManyVersions");
  const stored = await inspectUploadedObject({ companyId, storageKey: params.input.storageKey, fileName: params.input.fileName, mimeType: params.input.mimeType });
  if (!stored.ok) return stored.failure;

  const actor = oid(params.access.userId);
  const next = Math.max(0, ...existing.versions.map((version) => version.version)) + 1;
  // Append-only and optimistic: the push only applies while the array still has the length we read.
  const updated = await DocumentModel.findOneAndUpdate(
    { _id: existing._id, companyId, deletedAt: null, versions: { $size: count }, ...MUTABLE },
    {
      $push: { versions: { version: next, ...stored.version, uploadedBy: actor, uploadedAt: new Date(), note: params.input.note ?? null } },
      $set: { currentVersion: next, updatedBy: actor },
    },
    { returnDocument: "after" }
  ).lean<DocumentRow | null>();
  if (!updated) return fail(409, VERSION_CONFLICT_KEY);

  await recordAuditLog({
    entityType: "document",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "version_added",
    performedBy: params.access.userId,
    oldValue: { currentVersion: existing.currentVersion },
    newValue: { currentVersion: next, fileName: stored.version.fileName, size: stored.version.size, sha256: stored.version.sha256, note: params.input.note ?? null },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  return { success: true, data: (await enrichDocument(companyId, params.scope, updated)) as DocumentView };
}

// ── files made by the application ────────────────────────────────────────────

/** A name no other live document of the same place has: « Décompte n° 2 », « Décompte n° 2 (2) »… */
export async function uniqueDocumentName(params: { companyId: IdLike; projectId: IdLike | null; name: string; exceptId?: IdLike | null }): Promise<string> {
  const base = params.name.trim().slice(0, 190);
  const rows = await DocumentModel.find({
    companyId: oid(params.companyId),
    projectId: params.projectId ? oid(params.projectId) : null,
    deletedAt: null,
    ...(params.exceptId ? { _id: { $ne: oid(params.exceptId) } } : {}),
    name: new RegExp(`^${escapeRegex(base)}(?: \\(\\d+\\))?$`, "i"),
  })
    .select("name")
    .lean<Array<{ name: string }>>();
  const taken = new Set(rows.map((row) => row.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let next = 2;
  while (taken.has(`${base} (${next})`.toLowerCase())) next += 1;
  return `${base} (${next})`;
}

/**
 * Client report 28 Dec 2026 BUG-10: files a document made by the application (filled statement, VAT summary). One live
 * document per `originKey`: the first time it is created, afterwards the new file is its next version. Two requests at
 * the same moment end in the same document. `adoptId`: the document filed before the keys existed. `formerNames`: names
 * the application gave earlier; such a name follows the new one, a name typed by a person is kept.
 */
export async function fileGeneratedDocument(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: DocumentAccess;
  originKey: string;
  adoptId?: IdLike | null;
  formerNames?: readonly string[];
  input: CreateDocumentInput;
  ipAddress?: string | null;
}): Promise<DocumentResult<DocumentView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const { input, originKey } = params;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing =
      (await DocumentModel.findOne({ companyId, originKey, deletedAt: null }).select("_id name projectId originKey").lean<DocumentRow | null>()) ??
      (params.adoptId ? await DocumentModel.findOne({ _id: oid(params.adoptId), companyId, deletedAt: null, originKey: null }).select("_id name projectId originKey").lean<DocumentRow | null>() : null);
    if (!existing) {
      const name = await uniqueDocumentName({ companyId, projectId: input.projectId ?? null, name: input.name });
      const created = await createDocument({ companyId, scope: params.scope, access: params.access, input: { ...input, name }, originKey, ipAddress: params.ipAddress });
      if (created.success || created.message !== createI18nKey(VERSION_CONFLICT_KEY)) return created;
      continue;
    }
    const added = await addDocumentVersion({
      companyId,
      scope: params.scope,
      access: params.access,
      id: String(existing._id),
      input: { storageKey: input.storageKey, fileName: input.fileName, mimeType: input.mimeType, note: input.note ?? null },
      ipAddress: params.ipAddress,
    });
    if (!added.success) {
      if (added.message === createI18nKey(VERSION_CONFLICT_KEY)) continue;
      return added;
    }
    const set: Record<string, unknown> = {};
    if (!existing.originKey) set.originKey = originKey;
    const own = existing.name.replace(/ \(\d+\)$/, "").toLowerCase();
    if (own !== input.name.trim().toLowerCase() && (params.formerNames ?? []).some((name) => name.trim().toLowerCase() === own))
      set.name = await uniqueDocumentName({ companyId, projectId: existing.projectId ?? null, name: input.name, exceptId: existing._id });
    if (Object.keys(set).length === 0) return added;
    await DocumentModel.updateOne({ _id: existing._id, companyId, deletedAt: null }, { $set: set }, { timestamps: false }).catch((error: { code?: number }) => {
      // Another live document already holds the key: this one keeps its version, without the key.
      if (error?.code !== 11000) throw error;
    });
    return { success: true, data: { ...added.data, ...(typeof set.name === "string" ? { name: set.name } : {}) } };
  }
  return fail(409, VERSION_CONFLICT_KEY);
}

// ── read ─────────────────────────────────────────────────────────────────────

async function labelsFor(params: {
  companyId: ObjectIdT;
  scope: TenantScope | null;
  projectIds: unknown[];
  clientIds: unknown[];
  supplierIds: unknown[];
  userIds: unknown[];
}) {
  const ids = (values: unknown[]) => [...new Set(values.filter(Boolean).map(String).filter(isValidId))].map(oid);
  const [projects, clients, suppliers, users] = await Promise.all([
    ids(params.projectIds).length
      ? Project.find({ _id: { $in: ids(params.projectIds) }, companyId: params.companyId }).select("_id number name").lean<NameRow[]>()
      : Promise.resolve([] as NameRow[]),
    ids(params.clientIds).length
      ? Client.find(params.scope ? scopedFilter(params.scope, "user", { _id: { $in: ids(params.clientIds) } }) : { _id: { $in: ids(params.clientIds) }, companyId: params.companyId })
          .select("_id fullName companyName")
          .lean<NameRow[]>()
      : Promise.resolve([] as NameRow[]),
    ids(params.supplierIds).length
      ? Supplier.find(params.scope ? scopedFilter(params.scope, "user", { _id: { $in: ids(params.supplierIds) } }) : { _id: { $in: ids(params.supplierIds) }, companyId: params.companyId })
          .select("_id fullName companyName")
          .lean<NameRow[]>()
      : Promise.resolve([] as NameRow[]),
    ids(params.userIds).length
      ? User.find({ _id: { $in: ids(params.userIds) }, companyId: params.companyId }).select("_id name").lean<NameRow[]>()
      : Promise.resolve([] as NameRow[]),
  ]);
  const toMap = (rows: NameRow[], label: (row: NameRow) => string) => new Map(rows.map((row) => [String(row._id), label(row)]));
  const maps = {
    project: toMap(projects, (row) => [row.number, row.name].filter(Boolean).join(" · ")),
    client: toMap(clients, (row) => row.companyName || row.fullName || ""),
    supplier: toMap(suppliers, (row) => row.companyName || row.fullName || ""),
    user: toMap(users, (row) => row.name || ""),
  };
  const label = (kind: keyof typeof maps, id: unknown): Label | null =>
    id && maps[kind].has(String(id)) ? { _id: String(id), label: maps[kind].get(String(id)) as string } : null;
  const userName = (id: unknown) => (id ? maps.user.get(String(id)) ?? null : null);
  return { label, userName };
}

async function enrichDocument(companyId: ObjectIdT, scope: TenantScope | null, row: DocumentRow): Promise<DocumentView> {
  const { label, userName } = await labelsFor({
    companyId,
    scope,
    projectIds: [row.projectId],
    clientIds: [row.clientId],
    supplierIds: [row.supplierId],
    userIds: [row.createdBy, ...row.versions.map((version) => version.uploadedBy)],
  });
  const { deletedAt: _deleted, originKey: _origin, versions, ...rest } = row;
  void _deleted;
  void _origin;
  const categories = await categoriesOfCompany(companyId);
  return {
    ...rest,
    // Client spec 21 Dec 2026 §3.7: the category shown (own, or the default of its legacy category).
    categoryId: effectiveCategoryId(categories, row),
    source: "document",
    versions: [...versions]
      .sort((a, b) => b.version - a.version)
      .map(({ storageKey: _key, ...version }) => {
        void _key;
        return { ...version, uploadedByName: userName(version.uploadedBy), downloadUrl: versionDownloadUrl(row._id, version._id) };
      }),
    project: label("project", row.projectId),
    client: label("client", row.clientId),
    supplier: label("supplier", row.supplierId),
    createdByName: userName(row.createdBy),
  };
}

export async function getDocument(params: { companyId: IdLike; scope: TenantScope; access: DocumentAccess; id: string }): Promise<DocumentView | null> {
  const row = await findVisibleDocument(params);
  if (!row) return null;
  return enrichDocument(oid(params.companyId), params.scope, row);
}

/** The version to download (visible, non-deleted document) or null → 404. */
export async function findDocumentVersion(params: {
  companyId: IdLike;
  access: DocumentAccess;
  id: string;
  versionId: string;
}): Promise<{ document: DocumentRow; version: DocumentVersionRow } | null> {
  if (!isValidId(params.versionId)) return null;
  const document = await findVisibleDocument(params);
  const version = document?.versions.find((entry) => String(entry._id) === params.versionId.toLowerCase());
  return document && version ? { document, version } : null;
}

export async function recordDocumentDownload(params: {
  companyId: IdLike;
  userId: string;
  document: DocumentRow;
  version: DocumentVersionRow;
  ipAddress?: string | null;
}) {
  await recordAuditLog({
    entityType: "document",
    entityId: String(params.document._id),
    companyId: String(params.companyId),
    action: "downloaded",
    performedBy: params.userId,
    newValue: { version: params.version.version, versionId: String(params.version._id), fileName: params.version.fileName },
    ipAddress: params.ipAddress,
  });
}

type AggregatedItem = {
  _id: ObjectIdT;
  source: "document" | "client_attachment";
  name: string;
  category?: DocumentCategory | null;
  categoryId?: ObjectIdT | null;
  immutable?: boolean | null;
  projectId?: ObjectIdT | null;
  clientId?: ObjectIdT | null;
  supplierId?: ObjectIdT | null;
  currentVersion?: number | null;
  versionCount?: number | null;
  current?: { _id?: ObjectIdT; fileName?: string; mimeType?: string; size?: number; uploadedBy?: ObjectIdT } | null;
  updatedBy?: ObjectIdT | null;
  updatedAt?: Date | null;
  createdAt?: Date | null;
  adminType?: string | null;
  expiresAt?: Date | null;
};

/**
 * Documents (+ legacy client attachments, read-only, when the caller has clients:view and the query does not filter by
 * category or supplier: M03-D31) in one aggregation: $match {companyId…} → $unionWith → $sort → $facet (page + total).
 */
export async function listDocuments(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: DocumentAccess;
  query: DocumentListQuery;
  /** 360° profile: the documents of the contact itself, of its supplier record or of its projects. */
  contact?: { clientId: string | null; supplierId: string | null; projectIds: ReadonlyArray<ObjectIdT> };
}): Promise<{ items: DocumentListItem[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const query = params.query;
  const projectScope = await projectScopeCondition(companyId, params.access);
  const search = query.search ? new RegExp(escapeRegex(query.search), "i") : null;

  const documentMatch: Record<string, unknown> = { companyId, deletedAt: null };
  if (query.projectId) documentMatch.projectId = oid(query.projectId);
  if (query.clientId) documentMatch.clientId = oid(query.clientId);
  if (query.supplierId) documentMatch.supplierId = oid(query.supplierId);
  if (query.category) documentMatch.category = query.category;
  if (query.adminOnly) {
    documentMatch.adminType = { $type: "string" };
    documentMatch.projectId = null;
  }
  if (search) documentMatch.name = search;
  if (projectScope) documentMatch.$and = [projectScope];
  // Client spec 21 Dec 2026 §3.7: area + category tab.
  const categories = await categoriesOfCompany(companyId);
  if (query.area) {
    if (query.area === "company") documentMatch.projectId = null;
    else if (!query.projectId) Object.assign(documentMatch, areaMatch("project"));
    if (query.categoryId) {
      documentMatch.$and = [...((documentMatch.$and as unknown[]) ?? []), categoryCondition(categories.filter((row) => row.scope === query.area), query.area, query.categoryId)];
    }
  }
  if (params.contact) {
    const { clientId, supplierId, projectIds } = params.contact;
    const anyOf: Record<string, unknown>[] = [{ projectId: { $in: [...projectIds] } }];
    if (clientId) anyOf.push({ clientId: oid(clientId) });
    if (supplierId) anyOf.push({ supplierId: oid(supplierId) });
    documentMatch.$and = [...((documentMatch.$and as unknown[]) ?? []), { $or: anyOf }];
  }

  // A contact's own attachments have their list on the profile; a supplier record never has any.
  const includeLegacy = params.access.canViewClients && !query.category && !query.supplierId && !params.contact && !query.adminOnly && query.area !== "company" && (!query.categoryId || query.categoryId === "none");
  const legacyExtra: Record<string, unknown> = {};
  if (query.projectId) legacyExtra.projectId = oid(query.projectId);
  else if (query.area === "project") legacyExtra.projectId = { $ne: null };
  if (query.clientId) legacyExtra.clientId = oid(query.clientId);
  if (search) legacyExtra.fileName = search;
  const legacyMatch = scopedFilter(params.scope, "user", legacyExtra) as Record<string, unknown>;
  if (projectScope) legacyMatch.$and = [...((legacyMatch.$and as unknown[]) ?? []), projectScope];

  const skip = (query.page - 1) * query.limit;
  const [result] = await DocumentModel.aggregate<{ items: AggregatedItem[]; total: Array<{ n: number }> }>([
    { $match: documentMatch },
    {
      $project: {
        source: { $literal: "document" },
        name: 1,
        category: 1,
        categoryId: 1,
        immutable: 1,
        projectId: 1,
        clientId: 1,
        supplierId: 1,
        currentVersion: 1,
        versionCount: { $size: "$versions" },
        current: {
          $arrayElemAt: [{ $filter: { input: "$versions", as: "v", cond: { $eq: ["$$v.version", "$currentVersion"] } } }, 0],
        },
        updatedBy: 1,
        updatedAt: 1,
        createdAt: 1,
        adminType: 1,
        expiresAt: 1,
      },
    },
    { $project: { "current.storageKey": 0, "current.sha256": 0, "current.note": 0 } },
    ...(includeLegacy
      ? [
          {
            $unionWith: {
              coll: ClientAttachment.collection.name,
              pipeline: [
                { $match: legacyMatch },
                {
                  $project: {
                    source: { $literal: "client_attachment" },
                    name: "$fileName",
                    category: { $literal: "other" },
                    projectId: 1,
                    clientId: 1,
                    supplierId: { $literal: null },
                    currentVersion: { $literal: 1 },
                    versionCount: { $literal: 1 },
                    current: { fileName: "$fileName", mimeType: "$fileType", size: "$fileSize", uploadedBy: "$user" },
                    updatedBy: "$user",
                    updatedAt: 1,
                    createdAt: 1,
                  },
                },
              ],
            },
          },
        ]
      : []),
    { $sort: query.sort === "name" ? { name: 1, _id: 1 } : query.sort === "oldest" ? { updatedAt: 1, _id: 1 } : { updatedAt: -1, _id: -1 } },
    { $facet: { items: [{ $skip: skip }, { $limit: query.limit }], total: [{ $count: "n" }] } },
    // Browser / integration re-test 22 Dec 2026: « Tri par nom » ignores accents and case (« Déclaration » before « Divers »).
  ]).collation({ locale: "fr", strength: 1 });

  const rows = result?.items ?? [];
  const total = result?.total[0]?.n ?? 0;
  const { label, userName } = await labelsFor({
    companyId,
    scope: params.scope,
    projectIds: rows.map((row) => row.projectId),
    clientIds: rows.map((row) => row.clientId),
    supplierIds: rows.map((row) => row.supplierId),
    userIds: rows.map((row) => row.updatedBy ?? row.current?.uploadedBy),
  });
  const items: DocumentListItem[] = rows.map((row) => {
    const legacy = row.source === "client_attachment";
    const updater = row.updatedBy ?? row.current?.uploadedBy ?? null;
    const updaterName = userName(updater);
    return {
      _id: String(row._id),
      source: row.source,
      name: row.name,
      category: (row.category ?? "other") as DocumentCategory,
      categoryId: legacy ? null : effectiveCategoryId(categories, row),
      projectId: row.projectId ? String(row.projectId) : null,
      clientId: row.clientId ? String(row.clientId) : null,
      supplierId: row.supplierId ? String(row.supplierId) : null,
      currentVersion: row.currentVersion ?? 1,
      versionCount: row.versionCount ?? 1,
      fileName: row.current?.fileName ?? null,
      mimeType: row.current?.mimeType ?? null,
      size: typeof row.current?.size === "number" ? row.current.size : null,
      updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
      createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
      updatedBy: updater && updaterName !== null ? { _id: String(updater), name: updaterName } : null,
      project: label("project", row.projectId),
      client: label("client", row.clientId),
      supplier: label("supplier", row.supplierId),
      readOnly: legacy,
      downloadUrl: legacy
        ? row.clientId
          ? `/api/clients/${String(row.clientId)}/attachments/${String(row._id)}/file`
          : null
        : row.current?._id
          ? versionDownloadUrl(row._id, row.current._id)
          : null,
      adminType: (row.adminType ?? null) as AdminDocumentType | null,
      expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString().slice(0, 10) : null,
    };
  });
  return { items, pagination: buildPagination(query.page, query.limit, total) };
}

// ── update / delete ──────────────────────────────────────────────────────────

function auditable(row: DocumentRow): Record<string, unknown> {
  return {
    name: row.name,
    category: row.category,
    categoryId: row.categoryId ? String(row.categoryId) : null,
    projectId: row.projectId ? String(row.projectId) : null,
    clientId: row.clientId ? String(row.clientId) : null,
    supplierId: row.supplierId ? String(row.supplierId) : null,
    tags: row.tags ?? [],
  };
}

export async function updateDocument(params: {
  companyId: IdLike;
  scope: TenantScope;
  access: DocumentAccess;
  id: string;
  input: UpdateDocumentInput;
  ipAddress?: string | null;
}): Promise<DocumentResult<DocumentView>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleDocument(params);
  if (!existing) return fail(404, "documents.notFound");
  if (existing.immutable) return fail(409, IMMUTABLE_KEY);
  {
    // Client report 18 Dec 2026 I4: the documents of a cancelled / closed project are frozen (no version, change or deletion).
    const readOnly = await projectWriteFailure(companyId, existing.projectId);
    if (readOnly) return readOnly;
  }
  const input = params.input;
  const linksChanged = input.projectId !== undefined || input.clientId !== undefined || input.supplierId !== undefined;
  const set: Record<string, unknown> = { updatedBy: oid(params.access.userId) };
  if (input.name !== undefined) set.name = input.name;
  if (input.category !== undefined) set.category = input.category;
  if (input.tags !== undefined) set.tags = [...new Set(input.tags)];
  if (input.adminType !== undefined) set.adminType = input.adminType;
  if (input.expiresAt !== undefined) {
    const next = input.expiresAt ? new Date(`${input.expiresAt}T00:00:00.000Z`) : null;
    set.expiresAt = next;
    // A new expiry date gets its own reminders.
    if ((existing.expiresAt ? new Date(existing.expiresAt).getTime() : null) !== (next ? next.getTime() : null)) set.expiryReminders = [];
  }
  if (linksChanged) {
    const pick = (key: "projectId" | "clientId" | "supplierId") =>
      input[key] !== undefined ? input[key] : existing[key] ? String(existing[key]) : null;
    const projectId = pick("projectId");
    // A new project without an explicit client re-derives the client from that project.
    const clientId = input.projectId !== undefined && input.projectId && input.clientId === undefined ? null : pick("clientId");
    const refs = await resolveReferences({ companyId, scope: params.scope, access: params.access, projectId, clientId, supplierId: pick("supplierId") });
    if (!refs.ok) return refs.failure;
    Object.assign(set, refs.refs);
  }
  {
    // Client spec 21 Dec 2026 §3.7: the category must belong to the document's area; moving a document between
    // the company and a site drops a category of the other area (« Autres »).
    const scope = ("projectId" in set ? set.projectId : existing.projectId) ? "project" : "company";
    if (input.categoryId !== undefined) {
      const categoryRef = await resolveDocumentCategory(companyId, input.categoryId, scope);
      if (!categoryRef.ok) return categoryRef.failure;
      set.categoryId = categoryRef.id;
    } else if (existing.categoryId && linksChanged) {
      const kept = await resolveDocumentCategory(companyId, String(existing.categoryId), scope);
      if (!kept.ok) set.categoryId = null;
    }
  }
  const updated = await DocumentModel.findOneAndUpdate({ _id: existing._id, companyId, deletedAt: null, ...MUTABLE }, { $set: set }, { returnDocument: "after" }).lean<DocumentRow | null>();
  if (!updated) return fail(404, "documents.notFound");
  await recordEntityFieldDiff({
    entityType: "document",
    entityId: String(existing._id),
    companyId: String(companyId),
    performedBy: params.access.userId,
    previous: auditable(existing),
    next: auditable(updated),
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  return { success: true, data: await enrichDocument(companyId, params.scope, updated) };
}

export async function softDeleteDocument(params: {
  companyId: IdLike;
  access: DocumentAccess;
  id: string;
  ipAddress?: string | null;
}): Promise<DocumentResult<{ _id: string; deletedAt: Date }>> {
  const companyId = oid(params.companyId);
  const existing = await findVisibleDocument(params);
  if (!existing) return fail(404, "documents.notFound");
  if (existing.immutable) return fail(409, IMMUTABLE_KEY);
  {
    // Client report 18 Dec 2026 I4: the documents of a cancelled / closed project are frozen (no version, change or deletion).
    const readOnly = await projectWriteFailure(companyId, existing.projectId);
    if (readOnly) return readOnly;
  }
  const deletedAt = new Date();
  const result = await DocumentModel.updateOne(
    { _id: existing._id, companyId, deletedAt: null, ...MUTABLE },
    { $set: { deletedAt, updatedBy: oid(params.access.userId) } }
  );
  if (result.modifiedCount === 0) return fail(404, "documents.notFound");
  await recordAuditLog({
    entityType: "document",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.access.userId,
    oldValue: { name: existing.name, versions: existing.versions.length },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "deleted" });
  return { success: true, data: { _id: String(existing._id), deletedAt } };
}

/** Project summary counter (registered in lib/business-center/summary-counts.ts). */
export async function countProjectDocuments(companyId: ObjectIdT, projectId: ObjectIdT): Promise<number> {
  return DocumentModel.countDocuments({ companyId, projectId, deletedAt: null });
}

/**
 * M04/B5–B6: a document created by the server for a file that already exists in company storage (the tender
 * original under `tenders/`, M04-D3: referenced, never copied; or a rendered quote PDF). The file was checked
 * when it was stored, so no re-inspection here. Idempotent per (project, category, storage key): an existing
 * non-deleted record is returned. Accepts a Mongo session (quote → project transaction); with a session no audit
 * entry is written (the caller writes it after the commit).
 */
export async function createLinkedDocument(params: {
  companyId: IdLike;
  userId: string;
  projectId: IdLike;
  clientId?: IdLike | null;
  name: string;
  category: DocumentCategory;
  /** The company's own category (« Fiches techniques »); null = the default of `category`. */
  categoryId?: IdLike | null;
  file: { storageKey: string; fileName: string; mimeType: string; size: number; sha256: string | null };
  session?: mongoose.ClientSession | null;
  ipAddress?: string | null;
}): Promise<{ _id: string; created: boolean }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const session = params.session ?? null;
  const existing = await DocumentModel.findOne({
    companyId,
    projectId,
    category: params.category,
    "versions.storageKey": params.file.storageKey,
    deletedAt: null,
  })
    .select("_id")
    .session(session)
    .lean<{ _id: ObjectIdT } | null>();
  if (existing) return { _id: String(existing._id), created: false };

  const actor = oid(params.userId);
  const now = new Date();
  const [created] = (await DocumentModel.create(
    [
      {
        companyId,
        name: params.name.slice(0, 200),
        category: params.category,
        categoryId: params.categoryId ? oid(params.categoryId) : null,
        projectId,
        clientId: params.clientId ? oid(params.clientId) : null,
        versions: [{ version: 1, ...params.file, fileName: params.file.fileName.slice(0, 255), uploadedBy: actor, uploadedAt: now, note: null }],
        currentVersion: 1,
        tags: [],
        createdBy: actor,
        updatedBy: actor,
      },
    ],
    { session }
  )) as Array<{ _id: ObjectIdT; name: string; category: string }>;

  // Inside a transaction the caller audits after the commit (the audit log is not transactional).
  if (session) return { _id: String(created._id), created: true };
  await recordAuditLog({
    entityType: "document",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.userId,
    newValue: { name: created.name, category: created.category, version: 1, fileName: params.file.fileName, size: params.file.size, sha256: params.file.sha256 },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.userId, type: "created" });
  return { _id: String(created._id), created: true };
}

// ── garage sector: insurance claim documents (§9) ────────────────────────────

/**
 * A claim file uploaded through the documents presign (area "documents"): checked like any document (company key,
 * stored once, real size and sha256, allowed type), linked to the claim, its customer and its repair order.
 */
export async function createClaimDocument(params: {
  companyId: ObjectIdT;
  userId: string;
  claimId: ObjectIdT;
  clientId: ObjectIdT;
  projectId: ObjectIdT | null;
  name: string;
  category: DocumentCategory;
  storageKey: string;
  fileName?: string;
  mimeType?: string;
  ipAddress?: string | null;
}): Promise<DocumentResult<{ _id: string; name: string; fileName: string; mimeType: string; size: number }>> {
  await ConnectDb();
  const stored = await inspectUploadedObject({ companyId: params.companyId, storageKey: params.storageKey, fileName: params.fileName, mimeType: params.mimeType });
  if (!stored.ok) return stored.failure;
  return { success: true, data: await insertClaimDocument({ ...params, version: stored.version }) };
}

/** Bytes produced by the server (an attachment of an imported e-mail): stored under the documents area, then linked. */
export async function storeClaimDocumentBytes(params: {
  companyId: ObjectIdT;
  userId: string;
  claimId: ObjectIdT;
  clientId: ObjectIdT;
  projectId: ObjectIdT | null;
  name: string;
  category: DocumentCategory;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  ipAddress?: string | null;
}): Promise<DocumentResult<{ _id: string; name: string; fileName: string; mimeType: string; size: number }>> {
  await ConnectDb();
  const fileName = params.fileName.trim().slice(0, 255) || "file";
  const mimeType = params.mimeType.toLowerCase();
  const check = validateUpload({ area: "documents", contentType: mimeType, sizeBytes: params.bytes.byteLength });
  if (!check.ok) return { success: false, status: 400, message: check.message, field: "file" };
  const storageKey = buildCompanyStorageKey({ companyId: params.companyId, area: "documents", fileName });
  await getStorageDriver().putObject({ key: storageKey, body: Buffer.from(params.bytes), contentType: mimeType });
  const sha256 = createHash("sha256").update(params.bytes).digest("hex");
  return { success: true, data: await insertClaimDocument({ ...params, version: { storageKey, fileName, mimeType, size: params.bytes.byteLength, sha256 } }) };
}

async function insertClaimDocument(params: {
  companyId: ObjectIdT;
  userId: string;
  claimId: ObjectIdT;
  clientId: ObjectIdT;
  projectId: ObjectIdT | null;
  name: string;
  category: DocumentCategory;
  version: StoredVersion;
  ipAddress?: string | null;
}) {
  const actor = oid(params.userId);
  const now = new Date();
  const created = (await DocumentModel.create({
    companyId: params.companyId,
    name: params.name.slice(0, 200) || params.version.fileName.slice(0, 200),
    category: params.category,
    projectId: params.projectId,
    clientId: params.clientId,
    claimId: params.claimId,
    versions: [{ version: 1, ...params.version, uploadedBy: actor, uploadedAt: now, note: null }],
    currentVersion: 1,
    tags: [],
    createdBy: actor,
    updatedBy: actor,
  })) as { _id: ObjectIdT; name: string };
  await recordAuditLog({
    entityType: "document",
    entityId: String(created._id),
    companyId: String(params.companyId),
    action: "created",
    performedBy: params.userId,
    newValue: { name: created.name, category: params.category, version: 1, fileName: params.version.fileName, size: params.version.size, sha256: params.version.sha256, claimId: String(params.claimId) },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: params.userId, type: "created" });
  return { _id: String(created._id), name: created.name, fileName: params.version.fileName, mimeType: params.version.mimeType, size: params.version.size };
}
