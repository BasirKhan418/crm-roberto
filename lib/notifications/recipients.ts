/**
 * M05: active company members who hold `<moduleKey>:manage` (role defaults + role-matrix overrides). Used to address
 * "managers" notifications (absence requests and conflicts, completed checklists, supervisor reminders). Server-only.
 */
import mongoose from "mongoose";

import User from "@/db/models/User";
import type { RoleMatrixModuleKey } from "@/db/repository/role-matrix";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { COMPANY_ASSIGNABLE_ROLES } from "@/lib/permissions";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

export async function managerIdsFor(companyId: mongoose.Types.ObjectId, moduleKey: RoleMatrixModuleKey, featureFlags?: CompanyFeatureFlags): Promise<string[]> {
  const roles: string[] = [];
  for (const role of COMPANY_ASSIGNABLE_ROLES) {
    const permissions = await getEffectiveModulePermissions({ companyId: String(companyId), role, moduleKey, featureFlags });
    if (permissions.canManage) roles.push(role);
  }
  if (roles.length === 0) return [];
  const rows = await User.find({ companyId, role: { $in: roles }, account_status: { $ne: "suspended" }, accessRevokedAt: null, invitationStatus: { $ne: "revoked" } })
    .select("_id")
    .limit(500)
    .lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  return rows.map((row) => String(row._id));
}
