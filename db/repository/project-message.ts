/**
 * M06/B6: messages of a project thread, shared by the internal routes and the public external portal.
 * - Pages are newest-first by { createdAt, _id } (index { companyId, threadId, createdAt: -1, _id: -1 }), returned in
 *   chronological order; ?before=<messageId> continues with older messages.
 * - Attachments come only from the chat presign of the SAME thread (companies/<cid>/chat/<threadId>/…), are attached
 *   once (unique index), must exist in storage (real size measured), and consume quotas atomically
 *   (voice → voiceSeconds, video → videoBytes, every byte → storageBytes; 402 otherwise, rolled back on failure).
 * - Responses never contain storage keys: attachments are exposed by index (+ the download route for internal users).
 * - External viewers never see user ids, emails or phones, only display names; shared media only when
 *   sharedExternally AND canSeeSharedMedia.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import ProjectMedia from "@/db/models/ProjectMedia";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import { recordAuditLog } from "@/db/repository/audit";
import type { ThreadRow } from "@/db/repository/project-thread";
import { emitActivityChanged } from "@/lib/activity-events";
import { MESSAGE_EDIT_WINDOW_MS } from "@/lib/chat/constants";
import { deleteDecision, editDecision, isChatFeatureEnabled, requiredChatFeature, shouldTranscribe, usageIncrements, validateKindAttachments, type PostKind } from "@/lib/chat/message-rules";
import { announceMessage } from "@/lib/chat/notifications";
import { isChatAttachmentKey, measureStoredObject } from "@/lib/chat/storage";
import { enqueueTranscription } from "@/lib/chat/transcription-job";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { createI18nKey } from "@/lib/i18n/messages";
import { MEDIA_MAX_UPLOAD_BYTES, type CompanyQuotas, type MessageKind, type TranscriptStatus } from "@/lib/media/constants";
import { consumeQuota, QuotaExceededError, recordUsage, type UsageMetric } from "@/lib/usage/quotas";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;

export type Failure = { success: false; status: number; message: string; field?: string; quotaError?: QuotaExceededError };
export type Result<T> = { success: true; data: T } | Failure;

const oid = (value: IdLike) => (value instanceof mongoose.Types.ObjectId ? value : new mongoose.Types.ObjectId(String(value)));
const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);

export type AttachmentRow = { storageKey: string; originalName?: string | null; mimeType?: string | null; sizeBytes?: number | null; durationSec?: number | null; thumbnailKey?: string | null };

export type MessageRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  threadId: ObjectIdT;
  author: { type: "user" | "external" | "system"; userId?: ObjectIdT | null; externalParticipantId?: ObjectIdT | null; displayName?: string | null };
  kind: MessageKind;
  body: string;
  attachments?: AttachmentRow[];
  mediaIds?: ObjectIdT[];
  transcript?: { text?: string | null; status?: TranscriptStatus; language?: string | null } | null;
  editedAt?: Date | null;
  deletedAt?: Date | null;
  createdAt: Date;
  updatedAt?: Date;
};

const MESSAGE_FIELDS = "_id companyId projectId threadId author kind body attachments mediaIds transcript editedAt deletedAt createdAt updatedAt";

export type MessageViewer =
  | { type: "user"; userId: string }
  | { type: "external"; participantId: string; canSeeSharedMedia: boolean };

type AttachmentView = { index: number; originalName: string; mimeType: string; sizeBytes: number; durationSec: number | null };
type TranscriptView = { status: TranscriptStatus; text: string | null; language: string | null };

export type InternalMessageView = {
  _id: string;
  threadId: string;
  author: { type: "user" | "external" | "system"; userId: string | null; externalParticipantId: string | null; displayName: string };
  kind: MessageKind;
  body: string;
  attachments: Array<AttachmentView & { url: string }>;
  mediaIds: string[];
  transcript: TranscriptView;
  isOwn: boolean;
  editedAt: string | null;
  createdAt: string;
};

export type ExternalMessageView = {
  _id: string;
  author: { type: "user" | "external" | "system"; displayName: string; isMe: boolean };
  kind: MessageKind;
  body: string;
  attachments: AttachmentView[];
  media: Array<{ _id: string; title: string | null; kind: string }>;
  transcript: TranscriptView;
  editedAt: string | null;
  createdAt: string;
};

export type MessagePage<T> = { items: T[]; pagination: { limit: number; hasMore: boolean; nextBefore: string | null } };

function attachmentViews(row: MessageRow): AttachmentView[] {
  return (row.attachments ?? []).map((attachment, index) => ({
    index,
    originalName: attachment.originalName ?? "file",
    mimeType: attachment.mimeType ?? "application/octet-stream",
    sizeBytes: attachment.sizeBytes ?? 0,
    durationSec: attachment.durationSec ?? null,
  }));
}

function transcriptView(row: MessageRow): TranscriptView {
  return { status: row.transcript?.status ?? "none", text: row.transcript?.status === "ready" ? (row.transcript?.text ?? null) : null, language: row.transcript?.status === "ready" ? (row.transcript?.language ?? null) : null };
}

export function attachmentUrl(row: Pick<MessageRow, "_id" | "projectId" | "threadId">, index: number): string {
  return `/api/projects/${String(row.projectId)}/threads/${String(row.threadId)}/messages/${String(row._id)}/attachments/${index}`;
}

export function serializeInternalMessage(row: MessageRow, userId: string): InternalMessageView {
  return {
    _id: String(row._id),
    threadId: String(row.threadId),
    author: {
      type: row.author.type,
      userId: row.author.userId ? String(row.author.userId) : null,
      externalParticipantId: row.author.externalParticipantId ? String(row.author.externalParticipantId) : null,
      displayName: row.author.displayName ?? "",
    },
    kind: row.kind,
    body: row.body ?? "",
    attachments: attachmentViews(row).map((attachment) => ({ ...attachment, url: attachmentUrl(row, attachment.index) })),
    mediaIds: (row.mediaIds ?? []).map(String),
    transcript: transcriptView(row),
    isOwn: row.author.type === "user" && String(row.author.userId ?? "") === userId,
    editedAt: iso(row.editedAt),
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

export function serializeExternalMessage(row: MessageRow, participantId: string, sharedMedia: Map<string, { title: string | null; kind: string }>): ExternalMessageView {
  return {
    _id: String(row._id),
    author: { type: row.author.type, displayName: row.author.displayName ?? "", isMe: row.author.type === "external" && String(row.author.externalParticipantId ?? "") === participantId },
    kind: row.kind,
    body: row.body ?? "",
    attachments: attachmentViews(row),
    media: (row.mediaIds ?? []).filter((id) => sharedMedia.has(String(id))).map((id) => ({ _id: String(id), ...sharedMedia.get(String(id))! })),
    transcript: transcriptView(row),
    editedAt: iso(row.editedAt),
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

/** Shared, non-deleted media of the company among `ids` (what an external participant may see). */
async function sharedMediaMap(companyId: ObjectIdT, projectId: ObjectIdT, ids: ObjectIdT[]): Promise<Map<string, { title: string | null; kind: string }>> {
  if (ids.length === 0) return new Map();
  const rows = await ProjectMedia.find({ _id: { $in: ids }, companyId, projectId, sharedExternally: true, deletedAt: null })
    .select("_id title kind")
    .lean<Array<{ _id: ObjectIdT; title?: string | null; kind: string }>>();
  return new Map(rows.map((row) => [String(row._id), { title: row.title ?? null, kind: row.kind }]));
}

/**
 * "Is this chat object already attached?" (M05-D40 rule). The $type clause lets MongoDB use the unique partial index
 * project_message_attachment_key (a plain equality does not imply its partialFilterExpression and scanned every
 * message of the company through companyId_1: found by M06/T2).
 */
export function attachmentKeyInUseFilter(companyId: ObjectIdT, storageKey: string): Record<string, unknown> {
  return { companyId, "attachments.storageKey": { $eq: storageKey, $type: "string" } };
}

/** Filter of one page (exported for the index-usage test). */
export function messagePageFilter(params: { companyId: ObjectIdT; threadId: ObjectIdT; before?: { createdAt: Date; _id: ObjectIdT } | null }): Record<string, unknown> {
  const filter: Record<string, unknown> = { companyId: params.companyId, threadId: params.threadId, deletedAt: null };
  if (params.before) {
    filter.$or = [{ createdAt: { $lt: params.before.createdAt } }, { createdAt: params.before.createdAt, _id: { $lt: params.before._id } }];
  }
  return filter;
}

export const MESSAGE_PAGE_SORT = { createdAt: -1, _id: -1 } as const;

export async function listMessages<V extends MessageViewer>(params: {
  companyId: IdLike;
  thread: Pick<ThreadRow, "_id" | "projectId">;
  viewer: V;
  query: { before?: string; limit: number };
}): Promise<Result<MessagePage<V extends { type: "user" } ? InternalMessageView : ExternalMessageView>>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const threadId = params.thread._id;
  let before: { createdAt: Date; _id: ObjectIdT } | null = null;
  if (params.query.before) {
    const cursor = await ProjectMessage.findOne({ _id: oid(params.query.before), companyId, threadId }).select("_id createdAt").lean<{ _id: ObjectIdT; createdAt: Date } | null>();
    if (!cursor) return fail(400, "projectChat.validation.invalidCursor", "before");
    before = cursor;
  }
  const limit = params.query.limit;
  const rows = await ProjectMessage.find(messagePageFilter({ companyId, threadId, before }))
    .sort(MESSAGE_PAGE_SORT)
    .limit(limit + 1)
    .select(MESSAGE_FIELDS)
    .lean<MessageRow[]>();
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const nextBefore = hasMore ? String(page[page.length - 1]._id) : null;
  const chronological = page.reverse();
  let items: Array<InternalMessageView | ExternalMessageView>;
  const viewer: MessageViewer = params.viewer;
  if (viewer.type === "user") {
    items = chronological.map((row) => serializeInternalMessage(row, viewer.userId));
  } else {
    const media = viewer.canSeeSharedMedia ? await sharedMediaMap(companyId, params.thread.projectId, chronological.flatMap((row) => row.mediaIds ?? [])) : new Map();
    items = chronological.map((row) => serializeExternalMessage(row, viewer.participantId, media));
  }
  return { success: true, data: { items, pagination: { limit, hasMore, nextBefore } } as MessagePage<V extends { type: "user" } ? InternalMessageView : ExternalMessageView> };
}

// ── create ───────────────────────────────────────────────────────────────────

export type MessageAuthor =
  | { type: "user"; userId: string; displayName: string }
  | { type: "external"; participantId: string; displayName: string };

export type CreateMessageContext = {
  companyId: IdLike;
  company: { name: string; ownerUserId?: ObjectIdT | null; featureFlags: CompanyFeatureFlags; quotas: CompanyQuotas };
  project: { _id: ObjectIdT; number?: string | null; name: string; supervisorId?: ObjectIdT | null; teamUserIds?: ObjectIdT[] | null };
  thread: ThreadRow;
  author: MessageAuthor;
  input: { kind: PostKind; body: string; attachments: Array<{ storageKey: string; originalName: string; mimeType: string; durationSec?: number }>; mediaIds?: string[] };
  now?: Date;
};

async function rollback(companyId: ObjectIdT, consumed: Array<{ metric: UsageMetric; increment: number }>, now: Date) {
  for (const row of consumed) {
    await recordUsage({ companyId, metric: row.metric, increment: -row.increment, now }).catch((error) => console.error("[chat] usage rollback failed", { metric: row.metric, error }));
  }
}

export async function createMessage(params: CreateMessageContext): Promise<Result<MessageRow>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const { input, thread } = params;
  const now = params.now ?? new Date();
  const mediaIds = input.mediaIds ?? [];

  const issue = validateKindAttachments({ kind: input.kind, body: input.body, attachments: input.attachments, mediaCount: mediaIds.length });
  if (issue) return { success: false, status: 400, message: createI18nKey(issue.key), field: issue.field };
  // Paid options: voice / video need their feature flag (403) before anything is read or counted.
  if (!isChatFeatureEnabled(params.company.featureFlags, requiredChatFeature(input.kind))) return fail(403, "usage.featureDisabled");

  if (mediaIds.length > 0) {
    const count = await ProjectMedia.countDocuments({ _id: { $in: mediaIds.map(oid) }, companyId, projectId: thread.projectId, deletedAt: null });
    if (count !== mediaIds.length) return fail(400, "projectChat.errors.invalidMedia", "mediaIds");
  }

  const attachments: AttachmentRow[] = [];
  for (let index = 0; index < input.attachments.length; index += 1) {
    const attachment = input.attachments[index];
    const field = `attachments.${index}.storageKey`;
    if (!isChatAttachmentKey({ companyId, threadId: thread._id, key: attachment.storageKey })) return fail(400, "projectChat.errors.invalidStorageKey", field);
    if (await ProjectMessage.exists(attachmentKeyInUseFilter(companyId, attachment.storageKey))) return fail(409, "projectChat.errors.storageKeyInUse", field);
    const stored = await measureStoredObject(attachment.storageKey, MEDIA_MAX_UPLOAD_BYTES);
    if (!stored.ok) return fail(400, stored.reason === "too_large" ? "validation.fileTooLarge" : "projectChat.errors.objectMissing", field);
    attachments.push({
      storageKey: attachment.storageKey,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: stored.sizeBytes,
      durationSec: input.kind === "voice" ? Math.ceil(attachment.durationSec ?? 0) : null,
      thumbnailKey: null,
    });
  }

  const consumed: Array<{ metric: UsageMetric; increment: number }> = [];
  for (const row of usageIncrements({ kind: input.kind, attachments: attachments.map((attachment) => ({ sizeBytes: attachment.sizeBytes ?? 0, durationSec: attachment.durationSec })) })) {
    try {
      await consumeQuota({ companyId, metric: row.metric, increment: row.increment, now });
      consumed.push(row);
    } catch (error) {
      await rollback(companyId, consumed, now);
      if (error instanceof QuotaExceededError) return { success: false, status: 402, message: createI18nKey("usage.quotaExceeded"), quotaError: error };
      throw error;
    }
  }

  const transcribe = shouldTranscribe({ kind: input.kind, flags: params.company.featureFlags, quotas: params.company.quotas });
  let created: MessageRow;
  try {
    created = (
      await ProjectMessage.create({
        companyId,
        projectId: thread.projectId,
        threadId: thread._id,
        author:
          params.author.type === "user"
            ? { type: "user", userId: oid(params.author.userId), externalParticipantId: null, displayName: params.author.displayName }
            : { type: "external", userId: null, externalParticipantId: oid(params.author.participantId), displayName: params.author.displayName },
        kind: input.kind,
        body: input.body,
        attachments,
        mediaIds: mediaIds.map(oid),
        transcript: { text: null, status: transcribe ? "pending" : "none", language: null },
        // The author has read their own message.
        readBy: params.author.type === "user" ? [{ userId: oid(params.author.userId), externalParticipantId: null, at: now }] : [{ userId: null, externalParticipantId: oid(params.author.participantId), at: now }],
        editedAt: null,
        deletedAt: null,
      })
    ).toObject() as MessageRow;
  } catch (error) {
    await rollback(companyId, consumed, now);
    if ((error as { code?: unknown })?.code === 11000) return fail(409, "projectChat.errors.storageKeyInUse", "attachments");
    throw error;
  }

  await ProjectThread.updateOne({ _id: thread._id, companyId }, { $max: { lastMessageAt: created.createdAt } });
  if (params.author.type === "user") emitActivityChanged({ userId: params.author.userId, type: "created" });
  if (transcribe) await enqueueTranscription({ companyId: String(companyId), messageId: String(created._id) });
  await announceMessage({ companyId, company: params.company, project: params.project, thread, message: { _id: created._id, kind: created.kind, body: created.body, author: created.author }, now });
  return { success: true, data: created };
}

// ── edit / delete / read ─────────────────────────────────────────────────────

export async function findThreadMessage(params: { companyId: IdLike; threadId: ObjectIdT; messageId: string; includeDeleted?: boolean }): Promise<MessageRow | null> {
  if (!isId(params.messageId)) return null;
  await ConnectDb();
  return ProjectMessage.findOne({ _id: oid(params.messageId), companyId: oid(params.companyId), threadId: params.threadId, ...(params.includeDeleted ? {} : { deletedAt: null }) })
    .select(MESSAGE_FIELDS)
    .lean<MessageRow | null>();
}

export async function editMessage(params: { companyId: IdLike; thread: Pick<ThreadRow, "_id" | "projectId">; messageId: string; userId: string; body: string; ipAddress?: string | null; now?: Date }): Promise<Result<MessageRow>> {
  const message = await findThreadMessage({ companyId: params.companyId, threadId: params.thread._id, messageId: params.messageId });
  if (!message) return fail(404, "projectChat.messageNotFound");
  const now = params.now ?? new Date();
  const decision = editDecision({ message, userId: params.userId, now });
  if (decision === "deleted") return fail(404, "projectChat.messageNotFound");
  if (decision === "not_author" || decision === "not_editable") return fail(403, "projectChat.errors.notAuthor");
  if (decision === "expired") return fail(403, "projectChat.errors.editWindowExpired");
  // Conditional: still the author's, not deleted and still inside the window at write time.
  const updated = await ProjectMessage.findOneAndUpdate(
    { _id: message._id, companyId: message.companyId, threadId: message.threadId, deletedAt: null, "author.userId": oid(params.userId), createdAt: { $gte: new Date(now.getTime() - MESSAGE_EDIT_WINDOW_MS) } },
    { $set: { body: params.body, editedAt: now } },
    { returnDocument: "after" }
  )
    .select(MESSAGE_FIELDS)
    .lean<MessageRow | null>();
  if (!updated) return fail(403, "projectChat.errors.editWindowExpired");
  await recordAuditLog({
    entityType: "project",
    entityId: String(message.projectId),
    companyId: String(message.companyId),
    action: "updated",
    performedBy: params.userId,
    fieldName: `message:${String(message._id)}`,
    oldValue: { body: message.body },
    newValue: { body: params.body },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: params.userId, type: "updated" });
  return { success: true, data: updated };
}

export async function deleteMessage(params: { companyId: IdLike; thread: Pick<ThreadRow, "_id" | "projectId">; messageId: string; userId: string; canManage: boolean; ipAddress?: string | null; now?: Date }): Promise<Result<{ _id: string }>> {
  const message = await findThreadMessage({ companyId: params.companyId, threadId: params.thread._id, messageId: params.messageId });
  if (!message) return fail(404, "projectChat.messageNotFound");
  const decision = deleteDecision({ message, userId: params.userId, canManage: params.canManage });
  if (decision === "deleted") return fail(404, "projectChat.messageNotFound");
  if (decision === "forbidden") return fail(403, "projectChat.errors.notAuthor");
  const now = params.now ?? new Date();
  const updated = await ProjectMessage.updateOne({ _id: message._id, companyId: message.companyId, threadId: message.threadId, deletedAt: null }, { $set: { deletedAt: now } });
  if (updated.modifiedCount !== 1) return fail(404, "projectChat.messageNotFound");
  await recordAuditLog({
    entityType: "project",
    entityId: String(message.projectId),
    companyId: String(message.companyId),
    action: "deleted",
    performedBy: params.userId,
    fieldName: `message:${String(message._id)}`,
    oldValue: { body: message.body, kind: message.kind, authorType: message.author.type, authorUserId: message.author.userId ? String(message.author.userId) : null },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: params.userId, type: "deleted" });
  return { success: true, data: { _id: String(message._id) } };
}

/**
 * Marks every message of the thread (up to now) as read by the caller. Each document update re-checks
 * "readBy.userId ≠ caller" atomically, so concurrent calls never add the same reader twice.
 */
export async function markThreadRead(params: { companyId: IdLike; threadId: ObjectIdT; userId: string; now?: Date }): Promise<{ marked: number }> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const userId = oid(params.userId);
  const result = await ProjectMessage.updateMany(
    { companyId: oid(params.companyId), threadId: params.threadId, createdAt: { $lte: now }, deletedAt: null, "readBy.userId": { $ne: userId } },
    { $push: { readBy: { userId, externalParticipantId: null, at: now } } }
  );
  return { marked: result.modifiedCount };
}

export type AttachmentLookup = { message: MessageRow; attachment: AttachmentRow } | null;

export async function findMessageAttachment(params: { companyId: IdLike; threadId: ObjectIdT; messageId: string; index: number }): Promise<AttachmentLookup> {
  const message = await findThreadMessage(params);
  const attachment = message?.attachments?.[params.index];
  if (!message || !attachment?.storageKey) return null;
  return { message, attachment };
}

// ── external participants (public portal) ────────────────────────────────────

/** Ids of the external, non-archived threads of the participant's project that list the participant. */
export async function externalThreadIds(params: { companyId: ObjectIdT; projectId: ObjectIdT; participantId: ObjectIdT }): Promise<ObjectIdT[]> {
  await ConnectDb();
  return (await ProjectThread.distinct("_id", {
    companyId: params.companyId,
    projectId: params.projectId,
    visibility: "external",
    archivedAt: null,
    externalParticipantIds: params.participantId,
  })) as ObjectIdT[];
}

/** An attachment of a non-deleted message in one of the participant's threads, else null. */
export async function findExternalAttachment(params: { companyId: ObjectIdT; projectId: ObjectIdT; participantId: ObjectIdT; messageId: string; index: number }): Promise<AttachmentLookup> {
  if (!isId(params.messageId)) return null;
  const threadIds = await externalThreadIds(params);
  if (threadIds.length === 0) return null;
  const message = await ProjectMessage.findOne({ _id: oid(params.messageId), companyId: params.companyId, threadId: { $in: threadIds }, deletedAt: null })
    .select(MESSAGE_FIELDS)
    .lean<MessageRow | null>();
  const attachment = message?.attachments?.[params.index];
  if (!message || !attachment?.storageKey) return null;
  return { message, attachment };
}

export type SharedMediaRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  kind: string;
  title?: string | null;
  original?: { storageKey?: string | null; originalName?: string | null; mimeType?: string | null } | null;
  display?: { storageKey?: string | null } | null;
  thumbnail?: { storageKey?: string | null } | null;
};

/**
 * A project media item an external participant may open: sharedExternally, not deleted, of their project, AND
 * referenced by a non-deleted message of a thread they belong to. (canSeeSharedMedia is checked by the route.)
 */
export async function findExternalSharedMedia(params: { companyId: ObjectIdT; projectId: ObjectIdT; participantId: ObjectIdT; mediaId: string }): Promise<SharedMediaRow | null> {
  if (!isId(params.mediaId)) return null;
  await ConnectDb();
  const media = await ProjectMedia.findOne({ _id: oid(params.mediaId), companyId: params.companyId, projectId: params.projectId, sharedExternally: true, deletedAt: null })
    .select("_id companyId kind title original.storageKey original.originalName original.mimeType display.storageKey thumbnail.storageKey")
    .lean<SharedMediaRow | null>();
  if (!media) return null;
  const threadIds = await externalThreadIds(params);
  if (threadIds.length === 0) return null;
  const referenced = await ProjectMessage.exists({ companyId: params.companyId, threadId: { $in: threadIds }, deletedAt: null, mediaIds: media._id });
  return referenced ? media : null;
}
