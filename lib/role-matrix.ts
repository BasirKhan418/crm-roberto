import { getRoleMatrixOverride, type RoleMatrixModuleKey } from "@/db/repository/role-matrix";
import { getCompanyFeatureFlags, type CompanyFeatureFlags } from "@/lib/company-features";
import { getDefaultModulePermissions, normalizeRole, type AppRole, type PermissionModuleAction } from "@/lib/permissions";

export async function getEffectiveModulePermissions(params: {
  companyId?: string | null;
  role?: string | null;
  moduleKey: RoleMatrixModuleKey;
  /** M01: the company's flags when the caller already loaded the company (avoids a second load). */
  featureFlags?: CompanyFeatureFlags;
}) {
  const normalizedRole = normalizeRole(params.role);
  const defaults = getDefaultModulePermissions(normalizedRole, params.moduleKey);

  if (!params.companyId) {
    return defaults;
  }

  const advancedRoles = params.featureFlags
    ? params.featureFlags.advancedRoles
    : await getCompanyFeatureFlags(params.companyId).then((result) => result.success && result.featureFlags.advancedRoles);
  if (!advancedRoles) {
    return defaults;
  }

  if (normalizedRole === "super_admin") {
    return defaults;
  }

  const override = await getRoleMatrixOverride({
    companyId: params.companyId,
    role: normalizedRole as AppRole,
    moduleKey: params.moduleKey,
  });

  return override || defaults;
}

export async function requireModulePermission(params: {
  companyId?: string | null;
  role?: string | null;
  moduleKey: RoleMatrixModuleKey;
  action: PermissionModuleAction;
  /** M01: see getEffectiveModulePermissions. */
  featureFlags?: CompanyFeatureFlags;
}) {
  const permissions = await getEffectiveModulePermissions(params);

  const allowed =
    params.action === "view"
      ? permissions.canView
      : params.action === "create"
        ? permissions.canCreate
        : params.action === "edit"
          ? permissions.canEdit
          : params.action === "delete"
            ? permissions.canDelete
            : params.action === "export"
              ? permissions.canExport
              : permissions.canManage;

  if (!allowed) {
    return { success: false as const, message: "Forbidden", status: 403, permissions };
  }

  return { success: true as const, permissions };
}