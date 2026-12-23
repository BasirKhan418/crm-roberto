/**
 * Client spec 21 Dec 2026 §3.6 — « Affectation au choix : à un salarié (responsable d'équipe, son téléphone affiché)
 * ou à un chantier. Historique des affectations. » Assigning closes the open assignment and opens the new one;
 * "none" only closes it. The current one is copied on the resource (lists). Server-only.
 */
import mongoose from "mongoose";

import FleetAssignment, { type FleetAssignmentTarget } from "@/db/models/FleetAssignment";
import Project from "@/db/models/Project";
import User from "@/db/models/User";
import WorkshopResource from "@/db/models/WorkshopResource";
import { recordAuditLog } from "@/db/repository/audit";
import { createI18nKey } from "@/lib/i18n/messages";
import { projectWriteBlock } from "@/lib/projects/status";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
type Failure = { success: false; status: number; message: string; field?: string };
const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

export type FleetAssignmentView = {
  _id: string;
  target: FleetAssignmentTarget;
  user: { _id: string; name: string; phone: string | null } | null;
  project: { _id: string; label: string; address: string | null } | null;
  from: string;
  to: string | null;
  note: string | null;
  createdByName: string | null;
};

/** Current assignment of each resource, with the user's name + phone or the project label (lists, cards). */
export type CurrentAssignment = { target: FleetAssignmentTarget; user: { _id: string; name: string; phone: string | null } | null; project: { _id: string; label: string } | null; since: string };

type Row = { _id: ObjectIdT; target: FleetAssignmentTarget; userId?: ObjectIdT | null; projectId?: ObjectIdT | null; from: Date; to?: Date | null; note?: string | null; createdBy: ObjectIdT };
type CurrentRow = { target: FleetAssignmentTarget; userId?: ObjectIdT | null; projectId?: ObjectIdT | null; since: Date };

async function labels(companyId: ObjectIdT, userIds: ObjectIdT[], projectIds: ObjectIdT[]) {
  const [users, projects] = await Promise.all([
    userIds.length ? User.find({ _id: { $in: userIds }, companyId }).select("name phone").lean<Array<{ _id: ObjectIdT; name?: string; phone?: string | null }>>() : [],
    projectIds.length ? Project.find({ _id: { $in: projectIds }, companyId }).select("number name siteAddress").lean<Array<{ _id: ObjectIdT; number?: string; name?: string; siteAddress?: { street?: string; postalCode?: string; city?: string } | null }>>() : [],
  ]);
  return {
    user: new Map(users.map((row) => [String(row._id), { _id: String(row._id), name: row.name ?? "", phone: row.phone ?? null }])),
    project: new Map(
      projects.map((row) => [
        String(row._id),
        { _id: String(row._id), label: [row.number, row.name].filter(Boolean).join(" · "), address: [row.siteAddress?.street, [row.siteAddress?.postalCode, row.siteAddress?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null },
      ])
    ),
  };
}

export async function currentAssignments(companyIdLike: IdLike, rows: Array<{ _id: string; currentAssignment?: CurrentRow | null }>): Promise<Map<string, CurrentAssignment>> {
  const companyId = oid(companyIdLike);
  const withCurrent = rows.filter((row) => row.currentAssignment);
  if (withCurrent.length === 0) return new Map();
  const names = await labels(
    companyId,
    withCurrent.map((row) => row.currentAssignment!.userId).filter((id): id is ObjectIdT => Boolean(id)),
    withCurrent.map((row) => row.currentAssignment!.projectId).filter((id): id is ObjectIdT => Boolean(id))
  );
  return new Map(
    withCurrent.map((row) => {
      const current = row.currentAssignment!;
      const project = current.projectId ? names.project.get(String(current.projectId)) : null;
      return [
        row._id,
        {
          target: current.target,
          user: current.userId ? (names.user.get(String(current.userId)) ?? null) : null,
          project: project ? { _id: project._id, label: project.label } : null,
          since: new Date(current.since).toISOString(),
        },
      ];
    })
  );
}

/** The vehicle / equipment belongs to the caller's company (another company's id, or an unknown one, answers 404). */
export async function fleetResourceExists(companyIdLike: IdLike, resourceId: string): Promise<boolean> {
  if (!isId(resourceId)) return false;
  return Boolean(await WorkshopResource.exists({ _id: oid(resourceId), companyId: oid(companyIdLike) }));
}

export async function listFleetAssignments(companyIdLike: IdLike, resourceId: string): Promise<FleetAssignmentView[]> {
  if (!isId(resourceId)) return [];
  const companyId = oid(companyIdLike);
  const rows = await FleetAssignment.find({ companyId, resourceId: oid(resourceId) }).sort({ from: -1, _id: -1 }).limit(200).lean<Row[]>();
  const names = await labels(
    companyId,
    [...rows.map((row) => row.userId), ...rows.map((row) => row.createdBy)].filter((id): id is ObjectIdT => Boolean(id)),
    rows.map((row) => row.projectId).filter((id): id is ObjectIdT => Boolean(id))
  );
  return rows.map((row) => ({
    _id: String(row._id),
    target: row.target,
    user: row.userId ? (names.user.get(String(row.userId)) ?? null) : null,
    project: row.projectId ? (names.project.get(String(row.projectId)) ?? null) : null,
    from: new Date(row.from).toISOString(),
    to: row.to ? new Date(row.to).toISOString() : null,
    note: row.note ?? null,
    createdByName: names.user.get(String(row.createdBy))?.name ?? null,
  }));
}

export async function assignFleetResource(params: {
  companyId: IdLike;
  resourceId: string;
  target: FleetAssignmentTarget | "none";
  userId?: string | null;
  projectId?: string | null;
  note?: string | null;
  actorId: string;
  ipAddress?: string | null;
}): Promise<{ success: true } | Failure> {
  const companyId = oid(params.companyId);
  if (!isId(params.resourceId)) return fail(404, "garage.resources.errors.notFound");
  const resource = await WorkshopResource.findOne({ _id: oid(params.resourceId), companyId }).select("_id archivedAt currentAssignment").lean<{ _id: ObjectIdT; archivedAt?: Date | null; currentAssignment?: CurrentRow | null } | null>();
  if (!resource) return fail(404, "garage.resources.errors.notFound");
  if (resource.archivedAt) return fail(409, "fleetAssignment.archived");
  let userId: ObjectIdT | null = null;
  let projectId: ObjectIdT | null = null;
  if (params.target === "user") {
    if (!isId(params.userId) || !(await User.exists({ _id: oid(params.userId), companyId }))) return fail(400, "fleetAssignment.validation.unknownUser", "userId");
    userId = oid(params.userId);
  } else if (params.target === "project") {
    const project = isId(params.projectId) ? await Project.findOne({ _id: oid(params.projectId), companyId, deletedAt: null }).select("status").lean<{ status?: string } | null>() : null;
    if (!project || !isId(params.projectId)) return fail(400, "fleetAssignment.validation.unknownProject", "projectId");
    const blocked = projectWriteBlock(project.status);
    if (blocked) return fail(409, blocked, "projectId");
    projectId = oid(params.projectId);
  }
  const current = resource.currentAssignment;
  if (current && params.target !== "none" && current.target === params.target && String(current.userId ?? "") === String(userId ?? "") && String(current.projectId ?? "") === String(projectId ?? "")) {
    return fail(409, "fleetAssignment.validation.same");
  }
  if (!current && params.target === "none") return fail(409, "fleetAssignment.validation.nothingToEnd");

  const now = new Date();
  await FleetAssignment.updateMany({ companyId, resourceId: resource._id, to: null }, { $set: { to: now, endedBy: oid(params.actorId) } });
  if (params.target !== "none") {
    try {
      await FleetAssignment.create({ companyId, resourceId: resource._id, target: params.target, userId, projectId, from: now, note: params.note?.trim() || null, createdBy: oid(params.actorId) });
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) return fail(409, "fleetAssignment.conflict");
      throw error;
    }
  }
  await WorkshopResource.updateOne(
    { _id: resource._id, companyId },
    { $set: { currentAssignment: params.target === "none" ? null : { target: params.target, userId, projectId, since: now }, updatedBy: oid(params.actorId) } }
  );
  await recordAuditLog({
    entityType: "workshopResource",
    entityId: String(resource._id),
    companyId: String(companyId),
    action: "updated",
    fieldName: "assignment",
    oldValue: current ? { target: current.target, userId: current.userId ? String(current.userId) : null, projectId: current.projectId ? String(current.projectId) : null } : null,
    newValue: params.target === "none" ? null : { target: params.target, userId: userId ? String(userId) : null, projectId: projectId ? String(projectId) : null },
    performedBy: params.actorId,
    ipAddress: params.ipAddress ?? null,
  }).catch(() => undefined);
  return { success: true };
}
