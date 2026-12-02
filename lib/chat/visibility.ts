/**
 * M06/B6 thread visibility (M06-D10, shared with the B5 timeline). Pure.
 * - Internal user: projectChat:view AND project access AND (memberUserIds empty OR contains the user OR projectChat:manage).
 * - External participant: ONLY external, non-archived threads whose externalParticipantIds contain them.
 * Internal threads never carry external participants (enforced on create / update).
 */
import mongoose from "mongoose";

type IdLike = string | mongoose.Types.ObjectId | null | undefined;

export type ThreadVisibilityRow = {
  visibility: "internal" | "external" | string;
  memberUserIds?: IdLike[] | null;
  externalParticipantIds?: IdLike[] | null;
  archivedAt?: Date | string | null;
};

const contains = (ids: IdLike[] | null | undefined, id: IdLike) => Boolean(id) && (ids ?? []).some((value) => value && String(value) === String(id));

/** True when the thread is open to everyone with access (empty member list) or lists the user. */
export function isThreadMember(thread: ThreadVisibilityRow, userId: IdLike): boolean {
  const members = thread.memberUserIds ?? [];
  return members.length === 0 || contains(members, userId);
}

export function canUserSeeThread(params: {
  thread: ThreadVisibilityRow;
  userId: IdLike;
  canView: boolean;
  canManage: boolean;
  hasProjectAccess: boolean;
}): boolean {
  if (!params.canView || !params.hasProjectAccess) return false;
  return params.canManage || isThreadMember(params.thread, params.userId);
}

export function canExternalSeeThread(params: { thread: ThreadVisibilityRow; participantId: IdLike }): boolean {
  if (params.thread.visibility !== "external") return false;
  if (params.thread.archivedAt) return false;
  return contains(params.thread.externalParticipantIds, params.participantId);
}

/**
 * Mongo condition equivalent to the member rule of canUserSeeThread for list queries (project access and
 * projectChat:view are checked by the route before). Managers see every thread of the project.
 */
export function internalThreadMemberFilter(params: { userId: string; canManage: boolean }): Record<string, unknown> {
  if (params.canManage) return {};
  const conditions: Record<string, unknown>[] = [{ "memberUserIds.0": { $exists: false } }];
  if (mongoose.Types.ObjectId.isValid(params.userId) && /^[a-f\d]{24}$/i.test(params.userId)) {
    conditions.push({ memberUserIds: new mongoose.Types.ObjectId(params.userId) });
  }
  return { $or: conditions };
}
