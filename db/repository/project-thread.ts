/**
 * M06/B6: project threads. Every query is { companyId, projectId } scoped; visibility follows M06-D10
 * (lib/chat/visibility.ts). The project gate (assertProjectAccess) and projectChat permissions are checked by the
 * route before these functions run. Internal threads never accept external participants (400).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import ExternalParticipant from "@/db/models/ExternalParticipant";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { emitActivityChanged } from "@/lib/activity-events";
import { canUserSeeThread, internalThreadMemberFilter } from "@/lib/chat/visibility";
import { createI18nKey } from "@/lib/i18n/messages";
import type { ThreadVisibility } from "@/lib/media/constants";
import type { CreateThreadInput, ThreadListQuery, UpdateThreadInput } from "@/validators/project-chat.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;

export type Failure = { success: false; status: number; message: string; field?: string };
export type Result<T> = { success: true; data: T } | Failure;

/** Caller context computed by the route from the authorizer (projectChat permissions). */
export type ChatAccess = { userId: string; role: string; name: string; canView: boolean; canCreate: boolean; canEdit: boolean; canManage: boolean };

export type ThreadRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  title: string;
  visibility: ThreadVisibility;
  memberUserIds?: ObjectIdT[];
  externalParticipantIds?: ObjectIdT[];
  lastMessageAt?: Date | null;
  archivedAt?: Date | null;
  createdBy: ObjectIdT;
  createdAt?: Date;
  updatedAt?: Date;
};

export type ThreadView = {
  _id: string;
  projectId: string;
  title: string;
  visibility: ThreadVisibility;
  members: Array<{ _id: string; name: string }>;
  externalParticipants: Array<{ _id: string; name: string; role: string }>;
  lastMessageAt: string | null;
  archivedAt: string | null;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  unreadCount: number;
};

const oid = (value: IdLike) => (value instanceof mongoose.Types.ObjectId ? value : new mongoose.Types.ObjectId(String(value)));
const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);

export const THREAD_FIELDS = "_id companyId projectId title visibility memberUserIds externalParticipantIds lastMessageAt archivedAt createdBy createdAt updatedAt";

/**
 * Unread messages per thread for one internal user: not deleted, not authored by them, without their read mark
 * (POST …/read marks every message of the thread). First $match on companyId + threadId $in (index-served).
 */
export async function unreadCountsFor(params: { companyId: ObjectIdT; threadIds: ObjectIdT[]; userId: string }): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (params.threadIds.length === 0 || !isId(params.userId)) return counts;
  const userId = oid(params.userId);
  const rows = await ProjectMessage.aggregate<{ _id: ObjectIdT; count: number }>([
    { $match: unreadMatch({ companyId: params.companyId, threadIds: params.threadIds, userId }) },
    { $group: { _id: "$threadId", count: { $sum: 1 } } },
  ]);
  for (const row of rows) counts.set(String(row._id), row.count);
  return counts;
}

/** The $match of the unread aggregation (exported for the index-usage test). */
export function unreadMatch(params: { companyId: ObjectIdT; threadIds: ObjectIdT[]; userId: ObjectIdT }): Record<string, unknown> {
  return {
    companyId: params.companyId,
    threadId: { $in: params.threadIds },
    deletedAt: null,
    "author.userId": { $ne: params.userId },
    "readBy.userId": { $ne: params.userId },
  };
}

async function serializeThreads(companyId: ObjectIdT, rows: ThreadRow[], userId: string): Promise<ThreadView[]> {
  if (rows.length === 0) return [];
  const memberIds = [...new Set(rows.flatMap((row) => (row.memberUserIds ?? []).map(String)))];
  const participantIds = [...new Set(rows.flatMap((row) => (row.externalParticipantIds ?? []).map(String)))];
  const [users, participants, unread] = await Promise.all([
    memberIds.length ? User.find({ _id: { $in: memberIds.map(oid) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>() : [],
    participantIds.length
      ? ExternalParticipant.find({ _id: { $in: participantIds.map(oid) }, companyId }).select("_id name role").lean<Array<{ _id: ObjectIdT; name: string; role: string }>>()
      : [],
    unreadCountsFor({ companyId, threadIds: rows.map((row) => row._id), userId }),
  ]);
  const userNames = new Map(users.map((user) => [String(user._id), user.name ?? ""]));
  const participantById = new Map(participants.map((participant) => [String(participant._id), participant]));
  return rows.map((row) => ({
    _id: String(row._id),
    projectId: String(row.projectId),
    title: row.title,
    visibility: row.visibility,
    members: (row.memberUserIds ?? []).filter((id) => userNames.has(String(id))).map((id) => ({ _id: String(id), name: userNames.get(String(id)) ?? "" })),
    externalParticipants: (row.externalParticipantIds ?? [])
      .map((id) => participantById.get(String(id)))
      .filter((participant): participant is { _id: ObjectIdT; name: string; role: string } => Boolean(participant))
      .map((participant) => ({ _id: String(participant._id), name: participant.name, role: participant.role })),
    lastMessageAt: iso(row.lastMessageAt),
    archivedAt: iso(row.archivedAt),
    createdBy: String(row.createdBy),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    unreadCount: unread.get(String(row._id)) ?? 0,
  }));
}

export async function listThreads(params: {
  companyId: IdLike;
  projectId: IdLike;
  access: ChatAccess;
  query: ThreadListQuery;
}): Promise<{ items: ThreadView[]; pagination: { page: number; limit: number; total: number; totalPages: number } }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const filter: Record<string, unknown> = {
    companyId,
    projectId: oid(params.projectId),
    ...(params.query.includeArchived ? {} : { archivedAt: null }),
    ...(params.query.visibility ? { visibility: params.query.visibility } : {}),
    ...internalThreadMemberFilter({ userId: params.access.userId, canManage: params.access.canManage }),
  };
  const { page, limit } = params.query;
  const [rows, total] = await Promise.all([
    ProjectThread.find(filter).sort({ lastMessageAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).select(THREAD_FIELDS).lean<ThreadRow[]>(),
    ProjectThread.countDocuments(filter),
  ]);
  return { items: await serializeThreads(companyId, rows, params.access.userId), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

/** The thread when the caller may see it (M06-D10; project access already checked by the route), else null. */
export async function findVisibleThread(params: { companyId: IdLike; projectId: IdLike; threadId: string; access: ChatAccess }): Promise<ThreadRow | null> {
  if (!isId(params.threadId)) return null;
  await ConnectDb();
  const thread = await ProjectThread.findOne({ _id: oid(params.threadId), companyId: oid(params.companyId), projectId: oid(params.projectId) })
    .select(THREAD_FIELDS)
    .lean<ThreadRow | null>();
  if (!thread) return null;
  const visible = canUserSeeThread({ thread, userId: params.access.userId, canView: params.access.canView, canManage: params.access.canManage, hasProjectAccess: true });
  return visible ? thread : null;
}

export async function getThread(params: { companyId: IdLike; projectId: IdLike; threadId: string; access: ChatAccess }): Promise<Result<ThreadView>> {
  const thread = await findVisibleThread(params);
  if (!thread) return fail(404, "projectChat.threadNotFound");
  return { success: true, data: (await serializeThreads(thread.companyId, [thread], params.access.userId))[0] };
}

/** Members: same company, active, never the portal-only external_accountant → else 400 on memberUserIds. */
async function validateMembers(companyId: ObjectIdT, ids: string[]): Promise<ObjectIdT[] | null> {
  if (ids.length === 0) return [];
  const rows = await User.find({
    _id: { $in: ids.map(oid) },
    companyId,
    role: { $ne: "external_accountant" },
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
    invitationStatus: { $ne: "revoked" },
  })
    .select("_id")
    .lean<Array<{ _id: ObjectIdT }>>();
  return rows.length === ids.length ? ids.map(oid) : null;
}

/** External participants: of THIS project (and company) → else 400 on externalParticipantIds. */
async function validateParticipants(companyId: ObjectIdT, projectId: ObjectIdT, ids: string[]): Promise<ObjectIdT[] | null> {
  if (ids.length === 0) return [];
  const count = await ExternalParticipant.countDocuments({ _id: { $in: ids.map(oid) }, companyId, projectId });
  return count === ids.length ? ids.map(oid) : null;
}

async function audit(params: { thread: Pick<ThreadRow, "_id" | "companyId" | "projectId">; actorId: string; action: "created" | "updated" | "archived" | "restored"; oldValue?: unknown; newValue?: unknown; ipAddress?: string | null }) {
  // AuditLog has no thread entity type (enum owned elsewhere): filed on the project, fieldName "thread:<id>".
  await recordAuditLog({
    entityType: "project",
    entityId: String(params.thread.projectId),
    companyId: String(params.thread.companyId),
    action: params.action,
    performedBy: params.actorId,
    fieldName: `thread:${String(params.thread._id)}`,
    oldValue: params.oldValue ?? null,
    newValue: params.newValue ?? null,
    ipAddress: params.ipAddress ?? null,
  });
}

export async function createThread(params: { companyId: IdLike; projectId: IdLike; access: ChatAccess; input: CreateThreadInput; ipAddress?: string | null; now?: Date }): Promise<Result<ThreadView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const input = params.input;
  const externalIds = input.externalParticipantIds ?? [];
  if (input.visibility === "internal" && externalIds.length > 0) return fail(400, "projectChat.errors.externalOnInternal", "externalParticipantIds");
  // A restricted thread always includes its creator (otherwise they could not open what they just created).
  const requested = input.memberUserIds ?? [];
  const memberIds = requested.length > 0 && !requested.some((id) => id.toLowerCase() === params.access.userId.toLowerCase()) ? [...requested, params.access.userId] : requested;
  const members = await validateMembers(companyId, memberIds);
  if (!members) return fail(400, "projectChat.errors.invalidMember", "memberUserIds");
  const participants = await validateParticipants(companyId, projectId, externalIds);
  if (!participants) return fail(400, "projectChat.errors.invalidParticipant", "externalParticipantIds");
  const now = params.now ?? new Date();
  const created = (
    await ProjectThread.create({
      companyId,
      projectId,
      title: input.title,
      visibility: input.visibility,
      memberUserIds: members,
      externalParticipantIds: participants,
      lastMessageAt: now,
      archivedAt: null,
      createdBy: oid(params.access.userId),
    })
  ).toObject() as ThreadRow;
  await audit({ thread: created, actorId: params.access.userId, action: "created", newValue: { title: created.title, visibility: created.visibility, members: members.length, externalParticipants: participants.length }, ipAddress: params.ipAddress });
  emitActivityChanged({ userId: params.access.userId, type: "created" });
  return { success: true, data: (await serializeThreads(companyId, [created], params.access.userId))[0] };
}

/** Title, members, external participants (external threads only), archive / unarchive. Creator or projectChat:manage. */
export async function updateThread(params: { companyId: IdLike; projectId: IdLike; threadId: string; access: ChatAccess; input: UpdateThreadInput; ipAddress?: string | null; now?: Date }): Promise<Result<ThreadView>> {
  const thread = await findVisibleThread(params);
  if (!thread) return fail(404, "projectChat.threadNotFound");
  if (!params.access.canManage && String(thread.createdBy) !== params.access.userId) return fail(403, "projectChat.errors.notThreadOwner");
  const input = params.input;
  const set: Record<string, unknown> = {};
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  if (input.title !== undefined && input.title !== thread.title) {
    set.title = input.title;
    before.title = thread.title;
    after.title = input.title;
  }
  if (input.memberUserIds !== undefined) {
    const members = await validateMembers(thread.companyId, input.memberUserIds);
    if (!members) return fail(400, "projectChat.errors.invalidMember", "memberUserIds");
    set.memberUserIds = members;
    before.memberUserIds = (thread.memberUserIds ?? []).map(String).join(",");
    after.memberUserIds = members.map(String).join(",");
  }
  if (input.externalParticipantIds !== undefined) {
    if (thread.visibility === "internal" && input.externalParticipantIds.length > 0) return fail(400, "projectChat.errors.externalOnInternal", "externalParticipantIds");
    const participants = await validateParticipants(thread.companyId, thread.projectId, input.externalParticipantIds);
    if (!participants) return fail(400, "projectChat.errors.invalidParticipant", "externalParticipantIds");
    set.externalParticipantIds = participants;
    before.externalParticipantIds = (thread.externalParticipantIds ?? []).map(String).join(",");
    after.externalParticipantIds = participants.map(String).join(",");
  }
  let archiveAction: "archived" | "restored" | null = null;
  if (input.archived === true && !thread.archivedAt) {
    set.archivedAt = params.now ?? new Date();
    archiveAction = "archived";
  } else if (input.archived === false && thread.archivedAt) {
    set.archivedAt = null;
    archiveAction = "restored";
  }
  let row = thread;
  if (Object.keys(set).length > 0) {
    const updated = await ProjectThread.findOneAndUpdate({ _id: thread._id, companyId: thread.companyId, projectId: thread.projectId }, { $set: set }, { returnDocument: "after" })
      .select(THREAD_FIELDS)
      .lean<ThreadRow | null>();
    if (!updated) return fail(404, "projectChat.threadNotFound");
    row = updated;
    if (Object.keys(after).length > 0) await audit({ thread, actorId: params.access.userId, action: "updated", oldValue: before, newValue: after, ipAddress: params.ipAddress });
    if (archiveAction) await audit({ thread, actorId: params.access.userId, action: archiveAction, newValue: { archivedAt: iso(updated.archivedAt) }, ipAddress: params.ipAddress });
    emitActivityChanged({ userId: params.access.userId, type: "updated" });
  }
  return { success: true, data: (await serializeThreads(row.companyId, [row], params.access.userId))[0] };
}

// ── external participants (public portal) ────────────────────────────────────

/** External, non-archived threads of the participant's project that list the participant (M06-D10). */
export async function listExternalThreads(params: { companyId: ObjectIdT; projectId: ObjectIdT; participantId: ObjectIdT }): Promise<Array<{ _id: string; title: string; lastMessageAt: string | null }>> {
  await ConnectDb();
  const rows = await ProjectThread.find({ companyId: params.companyId, projectId: params.projectId, visibility: "external", archivedAt: null, externalParticipantIds: params.participantId })
    .sort({ lastMessageAt: -1, _id: -1 })
    .limit(100)
    .select("_id title lastMessageAt")
    .lean<Array<{ _id: ObjectIdT; title: string; lastMessageAt?: Date | null }>>();
  return rows.map((row) => ({ _id: String(row._id), title: row.title, lastMessageAt: iso(row.lastMessageAt) }));
}

/** The thread when the participant may see it (external, not archived, member), else null (→ 404). */
export async function findExternalThread(params: { companyId: ObjectIdT; projectId: ObjectIdT; participantId: ObjectIdT; threadId: string }): Promise<ThreadRow | null> {
  if (!isId(params.threadId)) return null;
  await ConnectDb();
  return ProjectThread.findOne({
    _id: oid(params.threadId),
    companyId: params.companyId,
    projectId: params.projectId,
    visibility: "external",
    archivedAt: null,
    externalParticipantIds: params.participantId,
  })
    .select(THREAD_FIELDS)
    .lean<ThreadRow | null>();
}
