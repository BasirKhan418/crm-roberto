/**
 * M06/B1.4: the one project gate of every M06 route (materials, media, chat). Loads the project with
 * { _id, companyId, deletedAt: null } and answers 404 otherwise (another company's project is never revealed).
 * Field staff (technician, standard_user) only reach "their" projects (M06-D6): supervisor, default team member, or
 * a non-deleted ProjectAssignment whose end day is at most FIELD_ACCESS_GRACE_DAYS before today (Luxembourg), so
 * upcoming sites (before-photos) and just-finished ones (after-photos, consumption) stay reachable. Managers,
 * administrators, secretaries and read-only users see every project of their company (their module permission
 * still decides what they may do).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import { addDays, businessToday, dayDate } from "@/lib/calendar/view";
import { createI18nKey } from "@/lib/i18n/messages";
import { normalizeRole, type AppRole } from "@/lib/permissions";

export const FIELD_STAFF_ROLES: readonly AppRole[] = ["technician", "standard_user"];
export const FIELD_ACCESS_GRACE_DAYS = 7;

export type ProjectAccessRow = {
  _id: mongoose.Types.ObjectId;
  companyId: mongoose.Types.ObjectId;
  number?: string | null;
  name?: string | null;
  status?: string | null;
  supervisorId?: mongoose.Types.ObjectId | null;
  teamUserIds?: mongoose.Types.ObjectId[];
  siteAddress?: Record<string, unknown> | null;
  clientId?: mongoose.Types.ObjectId | null;
  startDate?: Date | null;
  endDate?: Date | null;
};

export type ProjectAccessResult =
  | { ok: true; project: ProjectAccessRow; restricted: boolean }
  | { ok: false; status: 404; message: string };

/** Same failure shape as the repositories (failureResponse() in lib/projects/http.ts). */
const NOT_FOUND = { ok: false, status: 404, message: createI18nKey("projects.notFound") } as const;

const isId = (value: unknown): value is string | mongoose.Types.ObjectId =>
  value instanceof mongoose.Types.ObjectId || (typeof value === "string" && mongoose.Types.ObjectId.isValid(value) && /^[a-f\d]{24}$/i.test(value));

export function isFieldStaffRole(role: string | null | undefined): boolean {
  return FIELD_STAFF_ROLES.includes(normalizeRole(role));
}

export async function assertProjectAccess(params: {
  companyId: string | mongoose.Types.ObjectId;
  projectId: unknown;
  userId: string | mongoose.Types.ObjectId;
  role: string | null | undefined;
  now?: Date;
}): Promise<ProjectAccessResult> {
  if (!isId(params.projectId) || !isId(params.companyId)) return NOT_FOUND;
  await ConnectDb();
  const companyId = new mongoose.Types.ObjectId(String(params.companyId));
  const project = await Project.findOne({ _id: new mongoose.Types.ObjectId(String(params.projectId)), companyId, deletedAt: null })
    .select("_id companyId number name status supervisorId teamUserIds siteAddress clientId startDate endDate")
    .lean<ProjectAccessRow | null>();
  if (!project) return NOT_FOUND;
  if (!isFieldStaffRole(params.role)) return { ok: true, project, restricted: false };

  const userId = String(params.userId);
  if (String(project.supervisorId ?? "") === userId || (project.teamUserIds ?? []).some((id) => String(id) === userId)) {
    return { ok: true, project, restricted: true };
  }
  if (!isId(userId)) return NOT_FOUND;
  const earliestEnd = dayDate(addDays(businessToday(params.now ?? new Date()), -FIELD_ACCESS_GRACE_DAYS));
  const assignment = await ProjectAssignment.exists({
    companyId,
    projectId: project._id,
    userId: new mongoose.Types.ObjectId(userId),
    deletedAt: null,
    endDate: { $gte: earliestEnd },
  });
  return assignment ? { ok: true, project, restricted: true } : NOT_FOUND;
}

/**
 * Project ids a field-staff user may reach (same rule as assertProjectAccess), for list filters. Returns null when
 * the role is not restricted (every project of the company).
 */
export async function accessibleProjectIds(params: {
  companyId: string | mongoose.Types.ObjectId;
  userId: string | mongoose.Types.ObjectId;
  role: string | null | undefined;
  now?: Date;
}): Promise<mongoose.Types.ObjectId[] | null> {
  if (!isFieldStaffRole(params.role)) return null;
  if (!isId(params.userId) || !isId(params.companyId)) return [];
  await ConnectDb();
  const companyId = new mongoose.Types.ObjectId(String(params.companyId));
  const userId = new mongoose.Types.ObjectId(String(params.userId));
  const earliestEnd = dayDate(addDays(businessToday(params.now ?? new Date()), -FIELD_ACCESS_GRACE_DAYS));
  const [team, assigned] = await Promise.all([
    Project.find({ companyId, deletedAt: null, $or: [{ supervisorId: userId }, { teamUserIds: userId }] }).select("_id").lean<Array<{ _id: mongoose.Types.ObjectId }>>(),
    ProjectAssignment.distinct("projectId", { companyId, userId, deletedAt: null, endDate: { $gte: earliestEnd } }) as Promise<mongoose.Types.ObjectId[]>,
  ]);
  const ids = new Map<string, mongoose.Types.ObjectId>();
  for (const row of team) ids.set(String(row._id), row._id);
  for (const id of assigned) ids.set(String(id), id);
  if (ids.size === 0) return [];
  const live = await Project.find({ companyId, deletedAt: null, _id: { $in: [...ids.values()] } }).select("_id").lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  return live.map((row) => row._id);
}
