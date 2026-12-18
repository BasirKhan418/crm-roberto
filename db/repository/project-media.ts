/**
 * M06/B5: project photos, videos, documents and comments. companyId first, always; the project has already passed
 * assertProjectAccess (lib/projects/access.ts) in the route.
 *
 * Upload = presign (allow-list, size, storage quota 402, HMAC draft token bound to company + project + key) → PUT to
 * storage → create (key of THIS company and project, valid token, object exists, size + sha256 from the stored bytes,
 * attached once → 409, consumeQuota → 402) → "media-process" job (lib/media/schedule.ts).
 * Responses never contain storage keys: files are reached through GET …/media/[mediaId]/file?variant=….
 * location is stored only when CompanySettings.media.keepGps is true and is never returned otherwise.
 * Soft delete does not free quota (the stored objects are kept for audit; a purge tool would recordUsage(-size)).
 */
import { createHash } from "crypto";
import type { Readable } from "stream";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CompanySettings from "@/db/models/CompanySettings";
import ProjectMedia from "@/db/models/ProjectMedia";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { recordAuditLog, recordEntityFieldDiff } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import { addDays, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { ALERT_MEDIA_CATEGORIES, type ProjectMediaCategory, type ProjectMediaKind, type ProjectMediaPhase } from "@/lib/media/constants";
import { signMediaDraftToken, verifyMediaDraftToken } from "@/lib/media/draft-token";
import { buildProjectMediaKeys, isProjectMediaOriginalKey } from "@/lib/media/keys";
import { recoverStuckMedia, recoverUnqueuedMedia } from "@/lib/media/recover";
import { scheduleMediaProcessing } from "@/lib/media/schedule";
import {
  isBrowserImageMimeType,
  MEDIA_PRESIGN_EXPIRES_SECONDS,
  mediaExtensionForMime,
  normalizeMediaSettings,
  planMediaUpload,
  type MediaSettings,
} from "@/lib/media/upload-rules";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import type { ProjectAccessRow } from "@/lib/projects/access";
import { getStorageDriver } from "@/lib/storage/driver";
import { assertQuota, consumeQuota, QuotaExceededError, recordUsage } from "@/lib/usage/quotas";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { MediaFileVariant } from "@/validators/project-media.schema";
import type {
  CreateProjectMediaInput,
  MediaPresignInput,
  ProjectMediaListQuery,
  UpdateProjectMediaInput,
} from "@/validators/project-media.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
type Failure = { success: false; status: number; message: string; field?: string };
export type MediaResult<T> = { success: true; data: T } | Failure;

/** The uploader may delete their own item during this window (projectMedia:manage may always). */
export const MEDIA_OWN_DELETE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type MediaActor = { userId: string; canManage: boolean };

export type ProjectMediaRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  workItemId?: ObjectIdT | null;
  kind: ProjectMediaKind;
  phase: ProjectMediaPhase;
  category: ProjectMediaCategory;
  title?: string | null;
  comment?: string | null;
  original?: { storageKey?: string | null; originalName?: string | null; mimeType?: string | null; sizeBytes?: number | null; checksum?: string | null; width?: number | null; height?: number | null } | null;
  thumbnail?: { storageKey?: string | null; width?: number | null; height?: number | null } | null;
  display?: { storageKey?: string | null } | null;
  processingStatus: "pending" | "ready" | "failed";
  processingError?: string | null;
  recoveryAt?: Date | null;
  capturedAt?: Date | null;
  location?: { lat?: number | null; lng?: number | null; accuracyM?: number | null } | null;
  uploadedBy: ObjectIdT;
  sharedExternally?: boolean;
  linkedAmendmentId?: ObjectIdT | null;
  deletedAt?: Date | null;
  deletedBy?: ObjectIdT | null;
  createdAt?: Date;
  updatedAt?: Date;
};

/** API shape of a media item (no storage key, no deletion fields; location only when the company keeps GPS). */
export type ProjectMediaView = {
  _id: string;
  projectId: string;
  workItemId: string | null;
  kind: ProjectMediaKind;
  phase: ProjectMediaPhase;
  category: ProjectMediaCategory;
  title: string | null;
  comment: string | null;
  file: { originalName: string | null; mimeType: string | null; sizeBytes: number | null; checksum: string | null; width: number | null; height: number | null } | null;
  thumbnail: { width: number | null; height: number | null } | null;
  hasThumbnail: boolean;
  hasDisplay: boolean;
  /**
   * Client report 18 Dec 2026 I13: true when urls.display / urls.thumb point to the ORIGINAL of a browser-displayable
   * photo because its renditions do not exist (not processed yet, worker down, processing failed).
   */
  preview: boolean;
  urls: { original: string | null; display: string | null; thumb: string | null };
  processingStatus: "pending" | "ready" | "failed";
  processingError: string | null;
  capturedAt: string | null;
  location?: { lat: number; lng: number; accuracyM: number | null } | null;
  uploadedBy: { _id: string; name: string | null };
  sharedExternally: boolean;
  linkedAmendmentId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const iso = (value: Date | null | undefined) => (value instanceof Date ? value.toISOString() : null);

export const mediaFileUrl = (projectId: unknown, mediaId: unknown, variant: MediaFileVariant) =>
  `/api/projects/${String(projectId)}/media/${String(mediaId)}/file?variant=${variant}`;

// ── settings ─────────────────────────────────────────────────────────────────

export async function getMediaSettings(companyId: IdLike): Promise<MediaSettings> {
  await ConnectDb();
  const row = await CompanySettings.findOne({ companyId: oid(companyId) }).select("media").lean<{ media?: Record<string, unknown> } | null>();
  return normalizeMediaSettings(row?.media ?? null);
}

// ── serialization ────────────────────────────────────────────────────────────

async function userNames(companyId: ObjectIdT, ids: Array<ObjectIdT | null | undefined>): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter(isId);
  if (unique.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: unique.map((id) => new mongoose.Types.ObjectId(id)) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.name ?? ""]));
}

/** Client report 18 Dec 2026 I13: the original of this photo can be shown as it is by a browser (not HEIC / HEIF). */
export function canPreviewOriginal(row: Pick<ProjectMediaRow, "kind" | "original">): boolean {
  return row.kind === "photo" && Boolean(row.original?.storageKey) && isBrowserImageMimeType(row.original?.mimeType);
}

function toView(row: ProjectMediaRow, names: Map<string, string>, settings: MediaSettings): ProjectMediaView {
  const hasOriginal = Boolean(row.original?.storageKey);
  const hasDisplay = Boolean(row.display?.storageKey);
  const hasThumbnail = Boolean(row.thumbnail?.storageKey);
  // Client report 18 Dec 2026 I13: a JPEG / PNG / WebP photo is shown from its original while a rendition is missing.
  const previewUrl = canPreviewOriginal(row) ? mediaFileUrl(row.projectId, row._id, "preview") : null;
  const view: ProjectMediaView = {
    _id: String(row._id),
    projectId: String(row.projectId),
    workItemId: row.workItemId ? String(row.workItemId) : null,
    kind: row.kind,
    phase: row.phase,
    category: row.category,
    title: row.title ?? null,
    comment: row.comment ?? null,
    file: hasOriginal
      ? {
          originalName: row.original?.originalName ?? null,
          mimeType: row.original?.mimeType ?? null,
          sizeBytes: row.original?.sizeBytes ?? null,
          checksum: row.original?.checksum ?? null,
          width: row.original?.width ?? null,
          height: row.original?.height ?? null,
        }
      : null,
    thumbnail: hasThumbnail ? { width: row.thumbnail?.width ?? null, height: row.thumbnail?.height ?? null } : null,
    hasThumbnail,
    hasDisplay,
    preview: Boolean(previewUrl) && (!hasDisplay || !hasThumbnail),
    urls: {
      original: hasOriginal ? mediaFileUrl(row.projectId, row._id, "original") : null,
      display: hasDisplay ? mediaFileUrl(row.projectId, row._id, "display") : previewUrl,
      thumb: hasThumbnail ? mediaFileUrl(row.projectId, row._id, "thumb") : previewUrl,
    },
    processingStatus: row.processingStatus,
    processingError: row.processingError ?? null,
    capturedAt: iso(row.capturedAt ?? row.createdAt ?? null),
    uploadedBy: { _id: String(row.uploadedBy), name: names.get(String(row.uploadedBy)) ?? null },
    sharedExternally: row.sharedExternally === true,
    linkedAmendmentId: row.linkedAmendmentId ? String(row.linkedAmendmentId) : null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
  if (settings.keepGps) {
    const location = row.location;
    view.location = typeof location?.lat === "number" && typeof location?.lng === "number" ? { lat: location.lat, lng: location.lng, accuracyM: location.accuracyM ?? null } : null;
  }
  return view;
}

export async function serializeMedia(companyId: IdLike, rows: ProjectMediaRow[], settings?: MediaSettings): Promise<ProjectMediaView[]> {
  const company = oid(companyId);
  const [names, resolved] = await Promise.all([userNames(company, rows.map((row) => row.uploadedBy)), settings ? Promise.resolve(settings) : getMediaSettings(company)]);
  return rows.map((row) => toView(row, names, resolved));
}

// ── lookups ──────────────────────────────────────────────────────────────────

/** Non-deleted media item of THIS project and company, else null (→ 404). */
export async function findProjectMedia(params: { companyId: IdLike; projectId: IdLike; mediaId: string }): Promise<ProjectMediaRow | null> {
  if (!isId(params.mediaId)) return null;
  await ConnectDb();
  return ProjectMedia.findOne({ _id: new mongoose.Types.ObjectId(params.mediaId), companyId: oid(params.companyId), projectId: oid(params.projectId), deletedAt: null }).lean<ProjectMediaRow | null>();
}

async function workItemBelongs(companyId: ObjectIdT, projectId: ObjectIdT, workItemId: string): Promise<boolean> {
  if (!isId(workItemId)) return false;
  return Boolean(await WorkItem.exists({ _id: new mongoose.Types.ObjectId(workItemId), companyId, projectId, deletedAt: null }));
}

// ── presign ──────────────────────────────────────────────────────────────────

export type MediaPresignView = { uploadUrl: string; storageKey: string; mediaDraftToken: string; expiresIn: number };

/**
 * Checks the declared file (allow-list, kind, size vs CompanySettings.media.maxUploadMb / videoMessages) and the storage
 * quota (QuotaExceededError → 402 in the route; the large-video option also checks videoBytes), then returns a
 * presigned PUT for companies/<cid>/media/<projectId>/<uuid>/original.<ext> and the draft token.
 */
export async function prepareMediaUpload(params: {
  companyId: IdLike;
  projectId: IdLike;
  featureFlags: Pick<CompanyFeatureFlags, "videoMessages">;
  input: MediaPresignInput;
  now?: Date;
}): Promise<MediaResult<MediaPresignView>> {
  const companyId = oid(params.companyId);
  const settings = await getMediaSettings(companyId);
  const plan = planMediaUpload({ kind: params.input.kind, mimeType: params.input.mimeType, sizeBytes: params.input.sizeBytes, settings, videoMessages: params.featureFlags.videoMessages === true });
  if (!plan.ok) return fail(400, plan.message, plan.field);
  await assertQuota({ companyId, metric: "storageBytes", increment: params.input.sizeBytes, now: params.now });
  if (plan.usesVideoOption) await assertQuota({ companyId, metric: "videoBytes", increment: params.input.sizeBytes, now: params.now });

  const keys = buildProjectMediaKeys({ companyId, projectId: params.projectId, extension: mediaExtensionForMime(plan.mimeType) });
  const uploadUrl = await getStorageDriver().presignPut({ key: keys.original, contentType: plan.mimeType, expiresIn: MEDIA_PRESIGN_EXPIRES_SECONDS });
  const mediaDraftToken = signMediaDraftToken(
    { companyId: String(companyId), projectId: String(params.projectId), storageKey: keys.original, kind: params.input.kind, mimeType: plan.mimeType, fileName: params.input.fileName },
    params.now
  );
  return { success: true, data: { uploadUrl, storageKey: keys.original, mediaDraftToken, expiresIn: MEDIA_PRESIGN_EXPIRES_SECONDS } };
}

// ── create ───────────────────────────────────────────────────────────────────

/** Streams the stored object once: real size + sha256; stops (and reports "too_large") past `limit` bytes. */
async function hashStored(key: string, limit: number): Promise<{ ok: true; size: number; sha256: string } | { ok: false; reason: "missing" | "too_large" }> {
  let stream: Readable;
  try {
    stream = await getStorageDriver().getObjectStream(key);
  } catch {
    return { ok: false, reason: "missing" };
  }
  const hash = createHash("sha256");
  let size = 0;
  try {
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      size += buffer.length;
      if (size > limit) {
        stream.destroy();
        return { ok: false, reason: "too_large" };
      }
      hash.update(buffer);
    }
  } catch {
    return { ok: false, reason: "missing" };
  }
  return { ok: true, size, sha256: hash.digest("hex") };
}

const isDuplicateKey = (error: unknown) => (error as { code?: unknown })?.code === 11000;

function hintDate(value: string | undefined, now: Date): Date {
  if (!value) return now;
  const date = new Date(value);
  // A device clock far in the future is ignored (the EXIF date of the processor wins anyway).
  return Number.isNaN(date.getTime()) || date.getTime() > now.getTime() + 24 * 60 * 60 * 1000 ? now : date;
}

async function notifyAlertCategory(params: { companyId: ObjectIdT; project: ProjectAccessRow; media: ProjectMediaRow; actorId: string; actorName: string; featureFlags?: CompanyFeatureFlags }) {
  const { project, media } = params;
  if (!ALERT_MEDIA_CATEGORIES.includes(media.category)) return;
  const managers = await managerIdsFor(params.companyId, "projectMedia", params.featureFlags);
  const summary = (media.title || media.comment || media.original?.originalName || "").slice(0, 140);
  await notifyUsers({
    companyId: params.companyId,
    userIds: [project.supervisorId ? String(project.supervisorId) : null, ...managers],
    excludeUserId: params.actorId,
    type: "media_added",
    entityType: "media",
    entityId: media._id,
    entityName: `${project.number ?? ""} · ${project.name ?? ""}`.trim(),
    metadata: { projectId: String(project._id), category: media.category, phase: media.phase, kind: media.kind },
    link: `/projects/${String(project._id)}?tab=photos`,
    title: (locale) => translate(locale, "projectMedia.notification.addedTitle", { category: translate(locale, `projectMedia.categories.${media.category}`), number: project.number ?? "" }),
    message: (locale) => translate(locale, "projectMedia.notification.addedMessage", { name: params.actorName || "", summary }),
    push: true,
  });
}

export async function createProjectMedia(params: {
  companyId: IdLike;
  project: ProjectAccessRow;
  actor: MediaActor & { name: string };
  featureFlags: CompanyFeatureFlags;
  input: CreateProjectMediaInput;
  ipAddress?: string | null;
  now?: Date;
}): Promise<MediaResult<ProjectMediaView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = params.project._id;
  const input = params.input;
  const now = params.now ?? new Date();
  const settings = await getMediaSettings(companyId);

  if (input.workItemId && !(await workItemBelongs(companyId, projectId, input.workItemId))) return fail(400, "projectMedia.validation.invalidWorkItem", "workItemId");

  let original: NonNullable<ProjectMediaRow["original"]> | null = null;
  let charged: { storage: number; video: number } = { storage: 0, video: 0 };
  if (input.kind !== "comment") {
    const key = input.storageKey ?? "";
    if (!isProjectMediaOriginalKey({ companyId, projectId, key })) return fail(400, "projectMedia.validation.invalidStorageKey", "storageKey");
    const token = verifyMediaDraftToken(input.mediaDraftToken, { companyId: String(companyId), projectId: String(projectId), storageKey: key }, now);
    if (!token) return fail(400, "projectMedia.validation.invalidDraftToken", "mediaDraftToken");
    if (token.kind !== input.kind) return fail(400, "projectMedia.validation.invalidKind", "kind");
    if (await ProjectMedia.exists(mediaKeyInUseFilter(companyId, key))) return fail(409, "projectMedia.storageKeyInUse", "storageKey");

    const ceiling = planMediaUpload({ kind: token.kind, mimeType: token.mimeType, sizeBytes: 1, settings, videoMessages: params.featureFlags.videoMessages === true });
    if (!ceiling.ok) return fail(400, ceiling.message, ceiling.field);
    const stored = await hashStored(key, ceiling.maxBytes);
    if (!stored.ok) return stored.reason === "missing" ? fail(400, "projectMedia.validation.objectMissing", "storageKey") : fail(400, "projectMedia.validation.fileTooLarge", "storageKey");
    const plan = planMediaUpload({ kind: token.kind, mimeType: token.mimeType, sizeBytes: stored.size, settings, videoMessages: params.featureFlags.videoMessages === true });
    if (!plan.ok) return fail(400, plan.message, plan.field === "sizeBytes" ? "storageKey" : plan.field);

    // Atomic quota consumption; the large-video option also counts against videoBytes (compensated if that fails).
    await consumeQuota({ companyId, metric: "storageBytes", increment: stored.size, now });
    charged = { storage: stored.size, video: 0 };
    if (plan.usesVideoOption) {
      try {
        await consumeQuota({ companyId, metric: "videoBytes", increment: stored.size, now });
        charged.video = stored.size;
      } catch (error) {
        await recordUsage({ companyId, metric: "storageBytes", increment: -stored.size, now });
        throw error;
      }
    }
    original = { storageKey: key, originalName: token.fileName, mimeType: token.mimeType, sizeBytes: stored.size, checksum: stored.sha256, width: null, height: null };
  }

  const keepLocation = settings.keepGps && input.location;
  let created: ProjectMediaRow;
  try {
    created = (
      await ProjectMedia.create({
        companyId,
        projectId,
        workItemId: input.workItemId ? new mongoose.Types.ObjectId(input.workItemId) : null,
        kind: input.kind,
        phase: input.phase ?? "during",
        category: input.category ?? "progress",
        title: input.title ?? null,
        comment: input.comment ?? null,
        ...(original ? { original } : {}),
        processingStatus: original ? "pending" : "ready",
        processingError: null,
        capturedAt: hintDate(input.capturedAt, now),
        ...(keepLocation ? { location: { lat: input.location!.lat, lng: input.location!.lng, accuracyM: input.location!.accuracyM ?? null } } : {}),
        uploadedBy: oid(params.actor.userId),
        sharedExternally: false,
        deletedAt: null,
      })
    ).toObject() as ProjectMediaRow;
  } catch (error) {
    if (charged.storage) await recordUsage({ companyId, metric: "storageBytes", increment: -charged.storage, now });
    if (charged.video) await recordUsage({ companyId, metric: "videoBytes", increment: -charged.video, now });
    if (isDuplicateKey(error)) return fail(409, "projectMedia.storageKeyInUse", "storageKey");
    throw error;
  }

  await recordAuditLog({
    entityType: "projectMedia",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.actor.userId,
    newValue: {
      projectId: String(projectId),
      kind: created.kind,
      phase: created.phase,
      category: created.category,
      ...(original ? { fileName: original.originalName, mimeType: original.mimeType, sizeBytes: original.sizeBytes, sha256: original.checksum } : {}),
    },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actor.userId, type: "created" });
  if (original) {
    const queued = await scheduleMediaProcessing({ companyId: String(companyId), mediaId: String(created._id), attempt: 0 });
    // Client report 18 Dec 2026 I13: queue unreachable → the web process renders the photo itself (never stuck).
    if (!queued) await recoverUnqueuedMedia({ companyId, mediaId: String(created._id) }).catch((error) => console.error("[project-media:recover]", String(created._id), error));
  }
  await notifyAlertCategory({ companyId, project: params.project, media: created, actorId: params.actor.userId, actorName: params.actor.name, featureFlags: params.featureFlags });
  return { success: true, data: (await serializeMedia(companyId, [created], settings))[0] };
}

// ── list / get ───────────────────────────────────────────────────────────────

const LIST_PROJECTION =
  "_id companyId projectId workItemId kind phase category title comment original thumbnail display processingStatus processingError recoveryAt capturedAt location uploadedBy sharedExternally linkedAmendmentId createdAt updatedAt";

/**
 * "Is this original already attached?" (M05-D40 rule). The $type clause lets MongoDB use the unique partial index
 * project_media_original_key (a plain equality does not imply its partialFilterExpression and scanned every media
 * item of the company through companyId_1: found by M06/T2).
 */
export function mediaKeyInUseFilter(companyId: ObjectIdT, storageKey: string): Record<string, unknown> {
  return { companyId, "original.storageKey": { $eq: storageKey, $type: "string" } };
}

/** Filter of the media list (exported for the index-usage tests). from / to are Luxembourg calendar days, inclusive. */
export function mediaListFilter(companyId: ObjectIdT, projectId: ObjectIdT, query: Partial<ProjectMediaListQuery>): Record<string, unknown> {
  const filter: Record<string, unknown> = { companyId, projectId, deletedAt: null };
  if (query.phase) filter.phase = query.phase;
  if (query.category) filter.category = query.category;
  if (query.kind) filter.kind = query.kind;
  if (query.workItemId) filter.workItemId = new mongoose.Types.ObjectId(query.workItemId);
  if (query.from || query.to) {
    const range: Record<string, Date> = {};
    if (query.from) range.$gte = zonedWallTimeToUtc(query.from, "00:00");
    if (query.to) range.$lt = zonedWallTimeToUtc(addDays(query.to, 1), "00:00");
    filter.capturedAt = range;
  }
  return filter;
}

export const MEDIA_LIST_SORT = { capturedAt: -1, _id: -1 } as const;

export async function listProjectMedia(params: {
  companyId: IdLike;
  projectId: IdLike;
  query: ProjectMediaListQuery;
}): Promise<{ items: ProjectMediaView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const filter = mediaListFilter(companyId, oid(params.projectId), params.query);
  const { page, limit } = params.query;
  const [rows, total, settings] = await Promise.all([
    ProjectMedia.find(filter).sort(MEDIA_LIST_SORT).skip((page - 1) * limit).limit(limit).select(LIST_PROJECTION).lean<ProjectMediaRow[]>(),
    ProjectMedia.countDocuments(filter),
    getMediaSettings(companyId),
  ]);
  // Client report 18 Dec 2026 I13: photos the worker never processed are taken over by the web process.
  await recoverStuckMedia({ companyId, rows }).catch((error) => console.error("[project-media:recover]", error));
  return { items: await serializeMedia(companyId, rows, settings), pagination: buildPagination(page, limit, total) };
}

// ── update / delete / reprocess ──────────────────────────────────────────────

const auditable = (row: ProjectMediaRow) => ({
  title: row.title ?? null,
  comment: row.comment ?? null,
  phase: row.phase,
  category: row.category,
  workItemId: row.workItemId ? String(row.workItemId) : null,
  sharedExternally: row.sharedExternally === true,
});

export async function updateProjectMedia(params: {
  companyId: IdLike;
  projectId: IdLike;
  mediaId: string;
  actor: MediaActor;
  input: UpdateProjectMediaInput;
  ipAddress?: string | null;
}): Promise<MediaResult<ProjectMediaView>> {
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const existing = await findProjectMedia({ companyId, projectId, mediaId: params.mediaId });
  if (!existing) return fail(404, "projectMedia.notFound");
  const input = params.input;
  if (input.sharedExternally !== undefined && !params.actor.canManage) return fail(403, "projectMedia.shareForbidden", "sharedExternally");
  if (input.workItemId && !(await workItemBelongs(companyId, projectId, input.workItemId))) return fail(400, "projectMedia.validation.invalidWorkItem", "workItemId");

  const set: Record<string, unknown> = {};
  if (input.title !== undefined) set.title = input.title;
  if (input.comment !== undefined) {
    if (existing.kind === "comment" && !input.comment) return fail(400, "projectMedia.validation.commentRequired", "comment");
    set.comment = input.comment;
  }
  if (input.phase !== undefined) set.phase = input.phase;
  if (input.category !== undefined) set.category = input.category;
  if (input.workItemId !== undefined) set.workItemId = input.workItemId ? new mongoose.Types.ObjectId(input.workItemId) : null;
  if (input.sharedExternally !== undefined) set.sharedExternally = input.sharedExternally;

  const updated = await ProjectMedia.findOneAndUpdate({ _id: existing._id, companyId, projectId, deletedAt: null }, { $set: set }, { returnDocument: "after" }).lean<ProjectMediaRow | null>();
  if (!updated) return fail(404, "projectMedia.notFound");
  await recordEntityFieldDiff({
    entityType: "projectMedia",
    entityId: String(existing._id),
    companyId: String(companyId),
    performedBy: params.actor.userId,
    previous: auditable(existing),
    next: auditable(updated),
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: (await serializeMedia(companyId, [updated]))[0] };
}

/** projectMedia:manage, or the uploader within 24 h of the upload. Pure. */
export function canDeleteMedia(params: { actor: MediaActor; uploadedBy: unknown; createdAt: Date | null | undefined; now: Date }): boolean {
  if (params.actor.canManage) return true;
  if (String(params.uploadedBy) !== params.actor.userId) return false;
  const created = params.createdAt instanceof Date ? params.createdAt.getTime() : NaN;
  return Number.isFinite(created) && params.now.getTime() - created <= MEDIA_OWN_DELETE_WINDOW_MS;
}

export async function softDeleteProjectMedia(params: {
  companyId: IdLike;
  projectId: IdLike;
  mediaId: string;
  actor: MediaActor;
  ipAddress?: string | null;
  now?: Date;
}): Promise<MediaResult<{ _id: string }>> {
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const now = params.now ?? new Date();
  const existing = await findProjectMedia({ companyId, projectId, mediaId: params.mediaId });
  if (!existing) return fail(404, "projectMedia.notFound");
  if (!canDeleteMedia({ actor: params.actor, uploadedBy: existing.uploadedBy, createdAt: existing.createdAt, now })) return fail(403, "projectMedia.deleteForbidden");
  const result = await ProjectMedia.updateOne({ _id: existing._id, companyId, projectId, deletedAt: null }, { $set: { deletedAt: now, deletedBy: oid(params.actor.userId) } });
  if (result.modifiedCount !== 1) return fail(404, "projectMedia.notFound");
  await recordAuditLog({
    entityType: "projectMedia",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.actor.userId,
    oldValue: { projectId: String(projectId), kind: existing.kind, category: existing.category, title: existing.title ?? null },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.actor.userId, type: "deleted" });
  return { success: true, data: { _id: String(existing._id) } };
}

/** Manager retry of a failed item: failed → pending + a new job (409 for any other status). */
export async function reprocessProjectMedia(params: {
  companyId: IdLike;
  projectId: IdLike;
  mediaId: string;
  actor: MediaActor;
  ipAddress?: string | null;
}): Promise<MediaResult<ProjectMediaView>> {
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const existing = await findProjectMedia({ companyId, projectId, mediaId: params.mediaId });
  if (!existing) return fail(404, "projectMedia.notFound");
  if (existing.processingStatus !== "failed" || !existing.original?.storageKey) return fail(409, "projectMedia.notFailed");
  const updated = await ProjectMedia.findOneAndUpdate(
    { _id: existing._id, companyId, projectId, deletedAt: null, processingStatus: "failed" },
    { $set: { processingStatus: "pending", processingError: null } },
    { returnDocument: "after" }
  ).lean<ProjectMediaRow | null>();
  if (!updated) return fail(409, "projectMedia.notFailed");
  await recordAuditLog({
    entityType: "projectMedia",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "updated",
    performedBy: params.actor.userId,
    fieldName: "processingStatus",
    oldValue: "failed",
    newValue: "pending",
    ipAddress: params.ipAddress,
  });
  await scheduleMediaProcessing({ companyId: String(companyId), mediaId: String(existing._id), attempt: Date.now() });
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  return { success: true, data: (await serializeMedia(companyId, [updated]))[0] };
}

// ── files ────────────────────────────────────────────────────────────────────

export type MediaFileTarget = { media: ProjectMediaRow; key: string; fileName: string; contentType: string; disposition: "inline" | "attachment" };

/** The stored object of a variant, or null (→ 404) when the item or that variant does not exist. */
export async function findMediaFile(params: { companyId: IdLike; projectId: IdLike; mediaId: string; variant: MediaFileVariant }): Promise<MediaFileTarget | null> {
  const media = await findProjectMedia(params);
  if (!media) return null;
  const name = media.original?.originalName || "file";
  const base = name.replace(/\.[^.]+$/, "") || "file";
  if (params.variant === "original") {
    const key = media.original?.storageKey;
    return key ? { media, key, fileName: name, contentType: media.original?.mimeType || "application/octet-stream", disposition: "attachment" } : null;
  }
  if (params.variant === "preview") {
    // Client report 18 Dec 2026 I13: the display rendition when it exists, else the original shown inline.
    const displayKey = media.display?.storageKey;
    if (displayKey) return { media, key: displayKey, fileName: `${base}-display.jpg`, contentType: "image/jpeg", disposition: "inline" };
    const originalKey = media.original?.storageKey;
    return originalKey && canPreviewOriginal(media) ? { media, key: originalKey, fileName: name, contentType: String(media.original?.mimeType), disposition: "inline" } : null;
  }
  const key = params.variant === "display" ? media.display?.storageKey : media.thumbnail?.storageKey;
  return key ? { media, key, fileName: `${base}-${params.variant}.jpg`, contentType: "image/jpeg", disposition: "inline" } : null;
}

export async function recordMediaDownload(params: { companyId: IdLike; userId: string; media: ProjectMediaRow; ipAddress?: string | null }) {
  await recordAuditLog({
    entityType: "projectMedia",
    entityId: String(params.media._id),
    companyId: String(params.companyId),
    action: "downloaded",
    performedBy: params.userId,
    newValue: { variant: "original", fileName: params.media.original?.originalName ?? null, projectId: String(params.media.projectId) },
    ipAddress: params.ipAddress,
  });
}

export { QuotaExceededError };
