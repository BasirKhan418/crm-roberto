/**
 * Fleet & equipment (client request 18 Dec 2026): what the Fleet pages read on top of the planner resources
 * (WorkshopResource): « in use now » and the upcoming bookings (same busy entries as the planning conflicts), and the
 * resource's documents and photos (Document.resourceId, uploaded through the documents storage area).
 * Every query is filtered by companyId. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import DocumentModel from "@/db/models/Document";
import User from "@/db/models/User";
import WorkshopResource from "@/db/models/WorkshopResource";
import { recordAuditLog } from "@/db/repository/audit";
import { inspectUploadedObject } from "@/db/repository/document";
import { loadBusyEntries } from "@/db/repository/planning-conflicts";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import { listWorkshopResources, type WorkshopResourceRow } from "@/db/repository/workshop";
import { emitActivityChanged } from "@/lib/activity-events";
import { currentAssignments, type CurrentAssignment } from "@/lib/fleet/assignments";
import { FLEET_DOCUMENTS_MAX } from "@/lib/fleet/constants";
import { createI18nKey } from "@/lib/i18n/messages";
import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { validateUpload } from "@/lib/storage/limits";

type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type FleetResult<T> = { success: true; data: T } | Failure;

const DAY_MS = 24 * 60 * 60 * 1000;
const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const toId = (value: string) => new mongoose.Types.ObjectId(value);
const NOT_FOUND = "garage.resources.errors.notFound";

export type FleetUse = { source: string; label: string; start: string; end: string };
export type FleetListItem = WorkshopResourceRow & {
  inUse: FleetUse | null;
  photoUrl: string | null;
  assignedNames: Record<string, string>;
  /** Client spec 21 Dec 2026 §3.6: current assignment (employee with phone, or site). */
  assignment: CurrentAssignment | null;
};

async function assignmentsOf(companyId: ObjectIdT, ids: string[]): Promise<Map<string, CurrentAssignment>> {
  if (ids.length === 0) return new Map();
  const rows = await WorkshopResource.find({ companyId, _id: { $in: ids.map(toId) } }).select("_id currentAssignment").lean<Array<{ _id: ObjectIdT; currentAssignment?: { target: "user" | "project"; userId?: ObjectIdT | null; projectId?: ObjectIdT | null; since: Date } | null }>>();
  return currentAssignments(companyId, rows.map((row) => ({ _id: String(row._id), currentAssignment: row.currentAssignment ?? null })));
}
export type FleetDocument = { _id: string; name: string; fileName: string; mimeType: string; size: number; downloadUrl: string; isImage: boolean; addedAt: string };

/** Bookings of the resources between two instants (planning busy entries, the manual status excluded). */
async function usesOf(companyId: ObjectIdT, resourceIds: string[], start: Date, end: Date, locale: "en" | "fr") {
  if (resourceIds.length === 0) return [];
  const settings = (await loadCompanyPlanningContext(companyId)).planning;
  const entries = await loadBusyEntries({ companyId, window: { start, end }, userIds: [], resourceIds, vehicleIds: [], settings, locale });
  return entries
    .filter((entry) => entry.resourceType === "resource" && entry.source !== "fleet_status" && entry.start.getTime() < end.getTime() && entry.end.getTime() > start.getTime())
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Names of the assigned employees (company members only). */
async function namesOf(companyId: ObjectIdT, rows: WorkshopResourceRow[]): Promise<Record<string, string>> {
  const ids = [...new Set(rows.flatMap((row) => row.assignedUserIds))].filter(isId);
  if (ids.length === 0) return {};
  const users = await User.find({ _id: { $in: ids.map(toId) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>();
  return Object.fromEntries(users.map((row) => [String(row._id), row.name ?? ""]));
}

/** The cover photo of each resource: its most recent image document. */
async function coverPhotos(companyId: ObjectIdT, resourceIds: string[]): Promise<Map<string, string>> {
  if (resourceIds.length === 0) return new Map();
  const rows = await DocumentModel.find({ companyId, resourceId: { $in: resourceIds.map(toId) }, deletedAt: null, "versions.mimeType": /^image\// })
    .select("_id resourceId versions currentVersion")
    .sort({ createdAt: -1 })
    .limit(1000)
    .lean<Array<{ _id: ObjectIdT; resourceId: ObjectIdT; currentVersion: number; versions: Array<{ _id: ObjectIdT; version: number; mimeType: string }> }>>();
  const out = new Map<string, string>();
  for (const row of rows) {
    const key = String(row.resourceId);
    if (out.has(key)) continue;
    const version = row.versions.find((item) => item.version === row.currentVersion) ?? row.versions[row.versions.length - 1];
    if (version?.mimeType.startsWith("image/")) out.set(key, `/api/fleet/${key}/documents/${String(row._id)}/download?inline=1`);
  }
  return out;
}

export async function listFleet(params: { companyId: ObjectIdT; includeArchived?: boolean; locale: "en" | "fr"; now?: Date }): Promise<FleetListItem[]> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const rows = await listWorkshopResources({ companyId: params.companyId, includeArchived: params.includeArchived });
  const active = rows.filter((row) => !row.archivedAt).map((row) => row._id);
  const [uses, photos, names, assignments] = await Promise.all([
    usesOf(params.companyId, active, now, new Date(now.getTime() + 60_000), params.locale),
    coverPhotos(params.companyId, rows.map((row) => row._id)),
    namesOf(params.companyId, rows),
    assignmentsOf(params.companyId, rows.map((row) => row._id)),
  ]);
  const useOf = new Map<string, FleetUse>();
  for (const entry of uses) {
    if (!useOf.has(entry.resourceId)) useOf.set(entry.resourceId, { source: entry.source, label: entry.label, start: entry.start.toISOString(), end: entry.end.toISOString() });
  }
  return rows.map((row) => ({
    ...row,
    inUse: useOf.get(row._id) ?? null,
    photoUrl: photos.get(row._id) ?? null,
    assignedNames: Object.fromEntries(row.assignedUserIds.filter((id) => names[id]).map((id) => [id, names[id]])),
    assignment: assignments.get(row._id) ?? null,
  }));
}

export async function getFleetItem(params: { companyId: ObjectIdT; id: string; locale: "en" | "fr"; now?: Date }): Promise<FleetResult<{ item: FleetListItem; upcoming: FleetUse[]; documents: FleetDocument[] }>> {
  await ConnectDb();
  if (!isId(params.id)) return fail(404, NOT_FOUND);
  const now = params.now ?? new Date();
  const rows = await listWorkshopResources({ companyId: params.companyId, includeArchived: true });
  const row = rows.find((item) => item._id === params.id);
  if (!row) return fail(404, NOT_FOUND);
  const [uses, documents, assignedNames, assignments] = await Promise.all([
    usesOf(params.companyId, [row._id], now, new Date(now.getTime() + 60 * DAY_MS), params.locale),
    listFleetDocuments(params.companyId, row._id),
    namesOf(params.companyId, [row]),
    assignmentsOf(params.companyId, [row._id]),
  ]);
  const current = uses.find((entry) => entry.start.getTime() <= now.getTime() && entry.end.getTime() > now.getTime());
  const toUse = (entry: (typeof uses)[number]): FleetUse => ({ source: entry.source, label: entry.label, start: entry.start.toISOString(), end: entry.end.toISOString() });
  const photo = documents.find((doc) => doc.isImage);
  return {
    success: true,
    data: {
      item: { ...row, inUse: current ? toUse(current) : null, photoUrl: photo ? `${photo.downloadUrl}?inline=1` : null, assignedNames, assignment: assignments.get(row._id) ?? null },
      upcoming: uses.slice(0, 40).map(toUse),
      documents,
    },
  };
}

// ── documents and photos ─────────────────────────────────────────────────────

type DocRow = { _id: ObjectIdT; name: string; currentVersion: number; createdAt: Date; versions: Array<{ _id: ObjectIdT; version: number; fileName: string; mimeType: string; size: number; storageKey: string }> };

function documentView(resourceId: string, row: DocRow): FleetDocument {
  const version = row.versions.find((item) => item.version === row.currentVersion) ?? row.versions[row.versions.length - 1];
  return {
    _id: String(row._id),
    name: row.name,
    fileName: version.fileName,
    mimeType: version.mimeType,
    size: version.size,
    downloadUrl: `/api/fleet/${resourceId}/documents/${String(row._id)}/download`,
    isImage: version.mimeType.startsWith("image/"),
    addedAt: new Date(row.createdAt).toISOString(),
  };
}

async function listFleetDocuments(companyId: ObjectIdT, resourceId: string): Promise<FleetDocument[]> {
  const rows = await DocumentModel.find({ companyId, resourceId: toId(resourceId), deletedAt: null })
    .select("_id name versions currentVersion createdAt")
    .sort({ createdAt: -1 })
    .limit(FLEET_DOCUMENTS_MAX)
    .lean<DocRow[]>();
  return rows.map((row) => documentView(resourceId, row));
}

async function resourceExists(companyId: ObjectIdT, id: string) {
  return isId(id) && Boolean(await WorkshopResource.exists({ _id: toId(id), companyId }));
}

export async function prepareFleetUpload(params: { companyId: ObjectIdT; id: string; fileName: string; mimeType: string; size: number }): Promise<FleetResult<{ uploadUrl: string; storageKey: string; expiresIn: number }>> {
  await ConnectDb();
  if (!(await resourceExists(params.companyId, params.id))) return fail(404, NOT_FOUND);
  if ((await DocumentModel.countDocuments({ companyId: params.companyId, resourceId: toId(params.id), deletedAt: null })) >= FLEET_DOCUMENTS_MAX) return fail(409, "fleet.errors.tooManyDocuments");
  const check = validateUpload({ area: "documents", contentType: params.mimeType, sizeBytes: params.size });
  if (!check.ok) return { success: false, status: 400, message: check.message, field: check.reason === "content_type" ? "mimeType" : "size" };
  const storageKey = buildCompanyStorageKey({ companyId: params.companyId, area: "documents", fileName: params.fileName });
  const expiresIn = DEFAULT_PRESIGN_EXPIRES_SECONDS;
  const uploadUrl = await getStorageDriver().presignPut({ key: storageKey, contentType: params.mimeType, expiresIn });
  return { success: true, data: { uploadUrl, storageKey, expiresIn } };
}

/** Links an uploaded file (checked like any document: company key, stored once, real size and sha256, allowed type). */
export async function addFleetDocument(params: {
  companyId: ObjectIdT;
  userId: string;
  id: string;
  input: { storageKey: string; fileName?: string; mimeType?: string; name?: string | null };
  ipAddress?: string | null;
}): Promise<FleetResult<FleetDocument>> {
  await ConnectDb();
  if (!(await resourceExists(params.companyId, params.id))) return fail(404, NOT_FOUND);
  if ((await DocumentModel.countDocuments({ companyId: params.companyId, resourceId: toId(params.id), deletedAt: null })) >= FLEET_DOCUMENTS_MAX) return fail(409, "fleet.errors.tooManyDocuments");
  const stored = await inspectUploadedObject({ companyId: params.companyId, storageKey: params.input.storageKey, fileName: params.input.fileName, mimeType: params.input.mimeType });
  if (!stored.ok) return stored.failure;
  const actor = toId(params.userId);
  const now = new Date();
  const created = (await DocumentModel.create({
    companyId: params.companyId,
    name: (params.input.name?.trim() || stored.version.fileName).slice(0, 200),
    category: stored.version.mimeType.startsWith("image/") ? "photo" : "other",
    resourceId: toId(params.id),
    versions: [{ version: 1, ...stored.version, uploadedBy: actor, uploadedAt: now, note: null }],
    currentVersion: 1,
    tags: ["fleet"],
    createdBy: actor,
    updatedBy: actor,
  })) as unknown as { toObject: () => DocRow };
  const row = created.toObject();
  await recordAuditLog({
    entityType: "document",
    entityId: String(row._id),
    companyId: String(params.companyId),
    action: "created",
    performedBy: params.userId,
    newValue: { name: row.name, fileName: stored.version.fileName, size: stored.version.size, sha256: stored.version.sha256, resourceId: params.id },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: params.userId, type: "created" });
  return { success: true, data: documentView(params.id, row) };
}

export async function deleteFleetDocument(params: { companyId: ObjectIdT; userId: string; id: string; documentId: string; ipAddress?: string | null }): Promise<FleetResult<{ deleted: true }>> {
  await ConnectDb();
  if (!isId(params.id) || !isId(params.documentId)) return fail(404, "documents.notFound");
  const updated = await DocumentModel.findOneAndUpdate(
    { _id: toId(params.documentId), companyId: params.companyId, resourceId: toId(params.id), deletedAt: null, immutable: { $ne: true } },
    { $set: { deletedAt: new Date(), updatedBy: toId(params.userId) } }
  ).lean<{ _id: ObjectIdT; name: string } | null>();
  if (!updated) return fail(404, "documents.notFound");
  await recordAuditLog({
    entityType: "document",
    entityId: params.documentId,
    companyId: String(params.companyId),
    action: "deleted",
    performedBy: params.userId,
    oldValue: { name: updated.name, resourceId: params.id },
    ipAddress: params.ipAddress ?? null,
  });
  return { success: true, data: { deleted: true } };
}

/** The current version of a resource document, for the download route. */
export async function findFleetDocumentVersion(params: { companyId: ObjectIdT; id: string; documentId: string }) {
  await ConnectDb();
  if (!isId(params.id) || !isId(params.documentId)) return null;
  const row = await DocumentModel.findOne({ _id: toId(params.documentId), companyId: params.companyId, resourceId: toId(params.id), deletedAt: null })
    .select("_id companyId name versions currentVersion")
    .lean<{ _id: ObjectIdT; companyId: ObjectIdT; currentVersion: number; versions: DocRow["versions"] } | null>();
  if (!row) return null;
  const version = row.versions.find((item) => item.version === row.currentVersion) ?? row.versions[row.versions.length - 1];
  return version ? { document: row, version } : null;
}
