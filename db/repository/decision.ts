/**
 * M03/B4: project decision log. Reads/writes go through the project visibility (findVisibleProject → 404).
 * The author may edit or delete a decision for 24 h; administrator / super_admin may soft-delete it at any time.
 * Every write is audited (entityType "decision").
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import DecisionLog from "@/db/models/DecisionLog";
import DocumentModel from "@/db/models/Document";
import User from "@/db/models/User";
import { recordAuditLog, recordEntityFieldDiff } from "@/db/repository/audit";
import { findVisibleProject, type ProjectAccess } from "@/db/repository/project";
import { emitActivityChanged } from "@/lib/activity-events";
import { DECISION_ADMIN_ROLES, DECISION_EDIT_WINDOW_MS, decisionEditable } from "@/lib/documents/constants";
import { createI18nKey } from "@/lib/i18n/messages";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { CreateDecisionInput, DecisionListQuery, UpdateDecisionInput } from "@/validators/document.schema";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type DecisionResult<T> = { success: true; data: T } | Failure;

export type DecisionRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  title: string;
  decision: string;
  decidedBy?: ObjectIdT | null;
  decidedAt: Date;
  participants: string[];
  relatedDocumentIds: ObjectIdT[];
  createdBy: ObjectIdT;
  updatedBy?: ObjectIdT | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

export type DecisionView = Omit<DecisionRow, "deletedAt"> & {
  decidedByName: string | null;
  createdByName: string | null;
  relatedDocuments: Array<{ _id: string; name: string }>;
  /** The caller may edit it now (author, within 24 h). */
  editable: boolean;
  /** The caller may delete it now (author within 24 h, or administrator). */
  deletable: boolean;
};

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

function oid(value: IdLike): ObjectIdT {
  return typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

const isAuthor = (row: DecisionRow, access: ProjectAccess) => String(row.createdBy) === access.userId;
const canEdit = (row: DecisionRow, access: ProjectAccess, now: Date) => isAuthor(row, access) && decisionEditable(row.createdAt, now);
const canDelete = (row: DecisionRow, access: ProjectAccess, now: Date) => DECISION_ADMIN_ROLES.has(access.role) || canEdit(row, access, now);

async function enrich(companyId: ObjectIdT, access: ProjectAccess, rows: DecisionRow[]): Promise<DecisionView[]> {
  if (rows.length === 0) return [];
  const userIds = [...new Set(rows.flatMap((row) => [row.decidedBy, row.createdBy]).filter(Boolean).map(String))].map(oid);
  const documentIds = [...new Set(rows.flatMap((row) => row.relatedDocumentIds ?? []).map(String))].map(oid);
  const [users, documents] = await Promise.all([
    User.find({ _id: { $in: userIds }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>(),
    documentIds.length
      ? DocumentModel.find({ _id: { $in: documentIds }, companyId, deletedAt: null }).select("_id name").lean<Array<{ _id: ObjectIdT; name: string }>>()
      : Promise.resolve([] as Array<{ _id: ObjectIdT; name: string }>),
  ]);
  const names = new Map(users.map((user) => [String(user._id), user.name ?? ""]));
  const documentNames = new Map(documents.map((document) => [String(document._id), document.name]));
  const now = new Date();
  return rows.map((row) => {
    const { deletedAt: _deleted, ...rest } = row;
    void _deleted;
    return {
      ...rest,
      decidedByName: row.decidedBy ? names.get(String(row.decidedBy)) ?? null : null,
      createdByName: names.get(String(row.createdBy)) ?? null,
      relatedDocuments: (row.relatedDocumentIds ?? [])
        .filter((id) => documentNames.has(String(id)))
        .map((id) => ({ _id: String(id), name: documentNames.get(String(id)) as string })),
      editable: canEdit(row, access, now),
      deletable: canDelete(row, access, now),
    };
  });
}

/** decidedBy must be a user of the company; related documents non-deleted documents of the same project. */
async function validateReferences(params: {
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  decidedBy?: string | null;
  relatedDocumentIds?: string[];
}): Promise<Failure | null> {
  if (params.decidedBy && !(await User.exists({ _id: oid(params.decidedBy), companyId: params.companyId }))) {
    return fail(400, "projects.decisions.invalidReference", "decidedBy");
  }
  const documentIds = [...new Set(params.relatedDocumentIds ?? [])];
  if (documentIds.length > 0) {
    const found = await DocumentModel.countDocuments({ _id: { $in: documentIds.map(oid) }, companyId: params.companyId, projectId: params.projectId, deletedAt: null });
    if (found !== documentIds.length) return fail(400, "projects.decisions.invalidReference", "relatedDocumentIds");
  }
  return null;
}

export async function listDecisions(params: {
  companyId: IdLike;
  access: ProjectAccess;
  projectId: string;
  query: DecisionListQuery;
}): Promise<{ items: DecisionView[]; pagination: PaginationMeta } | null> {
  const companyId = oid(params.companyId);
  const project = await findVisibleProject({ companyId, access: params.access, id: params.projectId });
  if (!project) return null;
  const filter = { companyId, projectId: project._id, deletedAt: null };
  const [rows, total] = await Promise.all([
    DecisionLog.find(filter)
      .sort({ decidedAt: -1, _id: -1 })
      .skip((params.query.page - 1) * params.query.limit)
      .limit(params.query.limit)
      .lean<DecisionRow[]>(),
    DecisionLog.countDocuments(filter),
  ]);
  return { items: await enrich(companyId, params.access, rows), pagination: buildPagination(params.query.page, params.query.limit, total) };
}

export async function createDecision(params: {
  companyId: IdLike;
  access: ProjectAccess;
  projectId: string;
  input: CreateDecisionInput;
  ipAddress?: string | null;
}): Promise<DecisionResult<DecisionView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const project = await findVisibleProject({ companyId, access: params.access, id: params.projectId });
  if (!project) return fail(404, "projects.notFound");
  const input = params.input;
  const refError = await validateReferences({ companyId, projectId: project._id, decidedBy: input.decidedBy, relatedDocumentIds: input.relatedDocumentIds });
  if (refError) return refError;
  const actor = oid(params.access.userId);
  const created = (
    await DecisionLog.create({
      companyId,
      projectId: project._id,
      title: input.title,
      decision: input.decision,
      decidedBy: input.decidedBy ? oid(input.decidedBy) : actor,
      decidedAt: input.decidedAt ?? new Date(),
      participants: input.participants ?? [],
      relatedDocumentIds: [...new Set(input.relatedDocumentIds ?? [])].map(oid),
      createdBy: actor,
      updatedBy: actor,
    })
  ).toObject() as DecisionRow;
  await recordAuditLog({
    entityType: "decision",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.access.userId,
    newValue: { projectId: String(project._id), title: created.title, decidedAt: created.decidedAt.toISOString() },
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "created" });
  const [view] = await enrich(companyId, params.access, [created]);
  return { success: true, data: view };
}

async function findDecision(companyId: ObjectIdT, access: ProjectAccess, projectId: string, decisionId: string): Promise<DecisionRow | null> {
  if (!isValidId(decisionId)) return null;
  const project = await findVisibleProject({ companyId, access, id: projectId });
  if (!project) return null;
  return DecisionLog.findOne({ _id: oid(decisionId), companyId, projectId: project._id, deletedAt: null }).lean<DecisionRow | null>();
}

function auditable(row: DecisionRow): Record<string, unknown> {
  return {
    title: row.title,
    decision: row.decision,
    decidedBy: row.decidedBy ? String(row.decidedBy) : null,
    decidedAt: new Date(row.decidedAt).toISOString(),
    participants: row.participants ?? [],
    relatedDocumentIds: (row.relatedDocumentIds ?? []).map(String),
  };
}

export async function updateDecision(params: {
  companyId: IdLike;
  access: ProjectAccess;
  projectId: string;
  decisionId: string;
  input: UpdateDecisionInput;
  ipAddress?: string | null;
}): Promise<DecisionResult<DecisionView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const existing = await findDecision(companyId, params.access, params.projectId, params.decisionId);
  if (!existing) return fail(404, "projects.decisions.notFound");
  if (!isAuthor(existing, params.access)) return fail(403, "projects.decisions.notAuthor");
  const now = new Date();
  if (!decisionEditable(existing.createdAt, now)) return fail(403, "projects.decisions.editWindowClosed");
  const input = params.input;
  const refError = await validateReferences({ companyId, projectId: existing.projectId, decidedBy: input.decidedBy, relatedDocumentIds: input.relatedDocumentIds });
  if (refError) return refError;

  const set: Record<string, unknown> = { updatedBy: oid(params.access.userId) };
  if (input.title !== undefined) set.title = input.title;
  if (input.decision !== undefined) set.decision = input.decision;
  if (input.decidedAt !== undefined) set.decidedAt = input.decidedAt;
  if (input.decidedBy !== undefined) set.decidedBy = input.decidedBy ? oid(input.decidedBy) : null;
  if (input.participants !== undefined) set.participants = input.participants;
  if (input.relatedDocumentIds !== undefined) set.relatedDocumentIds = [...new Set(input.relatedDocumentIds)].map(oid);
  // The window is re-checked in the filter, so a save racing the 24 h boundary cannot slip through.
  const updated = await DecisionLog.findOneAndUpdate(
    { _id: existing._id, companyId, deletedAt: null, createdAt: { $gt: new Date(now.getTime() - DECISION_EDIT_WINDOW_MS) } },
    { $set: set },
    { returnDocument: "after" }
  ).lean<DecisionRow | null>();
  if (!updated) return fail(403, "projects.decisions.editWindowClosed");
  await recordEntityFieldDiff({
    entityType: "decision",
    entityId: String(existing._id),
    companyId: String(companyId),
    performedBy: params.access.userId,
    previous: auditable(existing),
    next: auditable(updated),
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "updated" });
  const [view] = await enrich(companyId, params.access, [updated]);
  return { success: true, data: view };
}

export async function deleteDecision(params: {
  companyId: IdLike;
  access: ProjectAccess;
  projectId: string;
  decisionId: string;
  ipAddress?: string | null;
}): Promise<DecisionResult<{ _id: string; deletedAt: Date }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const existing = await findDecision(companyId, params.access, params.projectId, params.decisionId);
  if (!existing) return fail(404, "projects.decisions.notFound");
  const now = new Date();
  if (!DECISION_ADMIN_ROLES.has(params.access.role)) {
    if (!isAuthor(existing, params.access)) return fail(403, "projects.decisions.notAuthor");
    if (!decisionEditable(existing.createdAt, now)) return fail(403, "projects.decisions.editWindowClosed");
  }
  const result = await DecisionLog.updateOne({ _id: existing._id, companyId, deletedAt: null }, { $set: { deletedAt: now, updatedBy: oid(params.access.userId) } });
  if (result.modifiedCount === 0) return fail(404, "projects.decisions.notFound");
  await recordAuditLog({
    entityType: "decision",
    entityId: String(existing._id),
    companyId: String(companyId),
    action: "deleted",
    performedBy: params.access.userId,
    oldValue: auditable(existing),
    ipAddress: params.ipAddress,
  });
  emitActivityChanged({ userId: params.access.userId, type: "deleted" });
  return { success: true, data: { _id: String(existing._id), deletedAt: now } };
}
