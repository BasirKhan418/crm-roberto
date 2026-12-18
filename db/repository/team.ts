/**
 * Universal Planning spec (18 Dec 2026): teams of company members. companyId first; members must be plannable members
 * of the same company. Writes: audit entry and planning cache invalidation.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Team from "@/db/models/Team";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { plannableUserFilter } from "@/db/repository/planning";
import { createI18nKey } from "@/lib/i18n/messages";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { TEAM_MAX } from "@/lib/planning/resources";
import type { TeamInput, UpdateTeamInput } from "@/validators/planning-resources.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type TeamResult<T> = { success: true; data: T } | Failure;

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const toId = (value: string | ObjectIdT) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

export type TeamRow = {
  _id: string;
  name: string;
  color: string | null;
  leaderUserId: string | null;
  memberUserIds: string[];
  departmentKey: string | null;
  notes: string | null;
  order: number;
  archivedAt: string | null;
};

type TeamDoc = {
  _id: ObjectIdT;
  name: string;
  color?: string | null;
  leaderUserId?: ObjectIdT | null;
  memberUserIds?: ObjectIdT[];
  departmentKey?: string | null;
  notes?: string | null;
  order?: number;
  archivedAt?: Date | null;
};

export const teamRow = (doc: TeamDoc): TeamRow => ({
  _id: String(doc._id),
  name: doc.name,
  color: doc.color ?? null,
  leaderUserId: doc.leaderUserId ? String(doc.leaderUserId) : null,
  memberUserIds: (doc.memberUserIds ?? []).map(String),
  departmentKey: doc.departmentKey ?? null,
  notes: doc.notes ?? null,
  order: doc.order ?? 0,
  archivedAt: doc.archivedAt ? new Date(doc.archivedAt).toISOString() : null,
});

export async function listTeams(params: { companyId: ObjectIdT; includeArchived?: boolean }): Promise<TeamRow[]> {
  await ConnectDb();
  const filter: Record<string, unknown> = { companyId: params.companyId };
  if (!params.includeArchived) filter.archivedAt = null;
  const docs = await Team.find(filter).sort({ archivedAt: 1, order: 1, name: 1 }).limit(500).lean<TeamDoc[]>();
  return docs.map(teamRow);
}

/** Members of the given teams (active teams of the company only), deduplicated. */
export async function teamMemberIds(companyId: ObjectIdT, teamIds: ReadonlyArray<string | ObjectIdT>): Promise<Map<string, string[]>> {
  const ids = [...new Set(teamIds.map(String))].filter(isId).map(toId);
  if (ids.length === 0) return new Map();
  await ConnectDb();
  const docs = await Team.find({ _id: { $in: ids }, companyId }).select("_id memberUserIds leaderUserId").lean<TeamDoc[]>();
  return new Map(docs.map((doc) => [String(doc._id), [...new Set([...(doc.leaderUserId ? [String(doc.leaderUserId)] : []), ...(doc.memberUserIds ?? []).map(String)])]]));
}

/** Teams a user belongs to (member or leader). */
export async function teamIdsOfUser(companyId: ObjectIdT, userId: string): Promise<ObjectIdT[]> {
  if (!isId(userId)) return [];
  await ConnectDb();
  const me = toId(userId);
  const docs = await Team.find({ companyId, $or: [{ memberUserIds: me }, { leaderUserId: me }] }).select("_id").lean<Array<{ _id: ObjectIdT }>>();
  return docs.map((doc) => doc._id);
}

async function checkMembers(companyId: ObjectIdT, userIds: string[]): Promise<Failure | null> {
  const unique = [...new Set(userIds)].filter(isId);
  if (unique.length !== new Set(userIds).size) return fail(400, "planning.errors.userNotAssignable", "memberUserIds");
  if (unique.length === 0) return null;
  const found = await User.countDocuments({ ...plannableUserFilter(companyId), _id: { $in: unique.map(toId) } });
  return found === unique.length ? null : fail(400, "planning.errors.userNotAssignable", "memberUserIds");
}

export async function createTeam(params: { companyId: ObjectIdT; userId: string; input: TeamInput; ipAddress?: string | null }): Promise<TeamResult<TeamRow>> {
  await ConnectDb();
  const count = await Team.countDocuments({ companyId: params.companyId, archivedAt: null });
  if (count >= TEAM_MAX) return fail(409, "planner.errors.tooManyTeams");
  const members = [...new Set([...(params.input.memberUserIds ?? []), ...(params.input.leaderUserId ? [params.input.leaderUserId] : [])])];
  const memberError = await checkMembers(params.companyId, members);
  if (memberError) return memberError;
  const doc = await Team.create({
    companyId: params.companyId,
    name: params.input.name,
    color: params.input.color ?? null,
    leaderUserId: params.input.leaderUserId ? toId(params.input.leaderUserId) : null,
    memberUserIds: members.map(toId),
    departmentKey: params.input.departmentKey ?? null,
    notes: params.input.notes ?? null,
    order: params.input.order ?? count,
    createdBy: toId(params.userId),
    updatedBy: toId(params.userId),
  });
  await recordAuditLog({
    companyId: String(params.companyId),
    performedBy: params.userId,
    action: "created",
    entityType: "team",
    entityId: String(doc._id),
    newValue: { name: doc.name, members: members.length },
    ipAddress: params.ipAddress,
  });
  await invalidatePlanningCache(params.companyId);
  return { success: true, data: teamRow(doc.toObject() as TeamDoc) };
}

export async function updateTeam(params: { companyId: ObjectIdT; userId: string; id: string; input: UpdateTeamInput; ipAddress?: string | null }): Promise<TeamResult<TeamRow>> {
  await ConnectDb();
  if (!isId(params.id)) return fail(404, "planner.errors.teamNotFound");
  const existing = await Team.findOne({ _id: toId(params.id), companyId: params.companyId }).lean<TeamDoc | null>();
  if (!existing) return fail(404, "planner.errors.teamNotFound");
  const input = params.input;
  const set: Record<string, unknown> = { updatedBy: toId(params.userId) };
  if (input.name !== undefined) set.name = input.name;
  if (input.color !== undefined) set.color = input.color ?? null;
  if (input.departmentKey !== undefined) set.departmentKey = input.departmentKey ?? null;
  if (input.notes !== undefined) set.notes = input.notes ?? null;
  if (input.order !== undefined) set.order = input.order;
  if (input.archived !== undefined) set.archivedAt = input.archived ? new Date() : null;
  if (input.leaderUserId !== undefined) set.leaderUserId = input.leaderUserId ? toId(input.leaderUserId) : null;
  if (input.memberUserIds !== undefined || input.leaderUserId) {
    const leader = input.leaderUserId !== undefined ? input.leaderUserId : existing.leaderUserId ? String(existing.leaderUserId) : null;
    const members = [...new Set([...(input.memberUserIds ?? (existing.memberUserIds ?? []).map(String)), ...(leader ? [leader] : [])])];
    const memberError = await checkMembers(params.companyId, members.filter((id) => (existing.memberUserIds ?? []).every((old) => String(old) !== id)));
    if (memberError) return memberError;
    set.memberUserIds = members.map(toId);
  }
  const doc = await Team.findOneAndUpdate({ _id: existing._id, companyId: params.companyId }, { $set: set }, { returnDocument: "after" }).lean<TeamDoc | null>();
  if (!doc) return fail(404, "planner.errors.teamNotFound");
  await recordAuditLog({
    companyId: String(params.companyId),
    performedBy: params.userId,
    action: input.archived === true ? "archived" : "updated",
    entityType: "team",
    entityId: String(doc._id),
    oldValue: { name: existing.name, members: (existing.memberUserIds ?? []).map(String) },
    newValue: { name: doc.name, members: (doc.memberUserIds ?? []).map(String), archived: Boolean(doc.archivedAt) },
    ipAddress: params.ipAddress,
  });
  await invalidatePlanningCache(params.companyId);
  return { success: true, data: teamRow(doc) };
}
