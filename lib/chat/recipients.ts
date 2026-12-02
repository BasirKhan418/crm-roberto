/**
 * M06/B6: internal people a new project message is announced to. A user is a recipient when they can see the thread
 * (M06-D10: projectChat:view with role defaults + role-matrix overrides, AND project access, AND member of the thread)
 * — for a restricted thread (memberUserIds not empty) only its members, so managers who can open every thread are
 * not pinged for conversations they are not part of. Field staff (technician, standard_user) need project access
 * (supervisor, team member, or an assignment that ended at most FIELD_ACCESS_GRACE_DAYS ago, like assertProjectAccess).
 * Active users only (notifyUsers filters suspended / revoked accounts again). Server-only.
 */
import mongoose from "mongoose";

import ProjectAssignment from "@/db/models/ProjectAssignment";
import User from "@/db/models/User";
import { addDays, businessToday, dayDate } from "@/lib/calendar/view";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { COMPANY_ASSIGNABLE_ROLES } from "@/lib/permissions";
import { FIELD_ACCESS_GRACE_DAYS, isFieldStaffRole } from "@/lib/projects/access";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

type ObjectIdT = mongoose.Types.ObjectId;

const MAX_RECIPIENTS = 500;

/** Roles holding projectChat:view in this company (defaults, or role-matrix overrides when advancedRoles is on). */
export async function projectChatViewerRoles(companyId: ObjectIdT, featureFlags?: CompanyFeatureFlags): Promise<string[]> {
  const roles: string[] = [];
  for (const role of COMPANY_ASSIGNABLE_ROLES) {
    const permissions = await getEffectiveModulePermissions({ companyId: String(companyId), role, moduleKey: "projectChat", featureFlags });
    if (permissions.canView) roles.push(role);
  }
  return roles;
}

/** User ids (strings) of the field staff that may reach this project (supervisor, team, recent assignment). */
export async function projectFieldAccessIds(params: {
  companyId: ObjectIdT;
  project: { _id: ObjectIdT; supervisorId?: ObjectIdT | null; teamUserIds?: ObjectIdT[] | null };
  now?: Date;
}): Promise<Set<string>> {
  const ids = new Set<string>();
  if (params.project.supervisorId) ids.add(String(params.project.supervisorId));
  for (const id of params.project.teamUserIds ?? []) ids.add(String(id));
  const earliestEnd = dayDate(addDays(businessToday(params.now ?? new Date()), -FIELD_ACCESS_GRACE_DAYS));
  const assigned = (await ProjectAssignment.distinct("userId", { companyId: params.companyId, projectId: params.project._id, deletedAt: null, endDate: { $gte: earliestEnd } })) as ObjectIdT[];
  for (const id of assigned) ids.add(String(id));
  return ids;
}

export async function threadRecipientIds(params: {
  companyId: ObjectIdT;
  project: { _id: ObjectIdT; supervisorId?: ObjectIdT | null; teamUserIds?: ObjectIdT[] | null };
  thread: { memberUserIds?: ObjectIdT[] | null };
  featureFlags?: CompanyFeatureFlags;
  now?: Date;
}): Promise<string[]> {
  const roles = await projectChatViewerRoles(params.companyId, params.featureFlags);
  if (roles.length === 0) return [];
  const members = params.thread.memberUserIds ?? [];
  const filter: Record<string, unknown> = {
    companyId: params.companyId,
    role: { $in: roles },
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
    invitationStatus: { $ne: "revoked" },
  };
  if (members.length > 0) filter._id = { $in: members };
  const users = await User.find(filter).select("_id role").limit(MAX_RECIPIENTS).lean<Array<{ _id: ObjectIdT; role?: string }>>();
  if (!users.some((user) => isFieldStaffRole(user.role))) return users.map((user) => String(user._id));
  const fieldAccess = await projectFieldAccessIds({ companyId: params.companyId, project: params.project, now: params.now });
  return users.filter((user) => !isFieldStaffRole(user.role) || fieldAccess.has(String(user._id))).map((user) => String(user._id));
}
