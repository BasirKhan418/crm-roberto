/**
 * M02: authorize with the first permission that passes, e.g. "customFields:view OR clients:view"
 * (forms need the definitions of their entity). Only a plain role-matrix refusal (403 "Forbidden")
 * moves on to the next option; 401, a disabled feature or a suspended company stops at once.
 */
import { ROLE_MATRIX_MODULES, type RoleMatrixModuleKey } from "@/db/repository/role-matrix";
import { authorizeCompanyRoute, type CompanyRouteAccess } from "@/lib/company-route-access";
import type { CompanyFeatureKey } from "@/lib/company-features";
import type { PermissionModuleAction } from "@/lib/permissions";

export type RouteAccessOption = { moduleKey: string; action: PermissionModuleAction; feature?: CompanyFeatureKey };

export function isRoleMatrixModule(moduleKey: string): moduleKey is RoleMatrixModuleKey {
  return (ROLE_MATRIX_MODULES as readonly string[]).includes(moduleKey);
}

export async function authorizeCompanyRouteAny(options: RouteAccessOption[]): Promise<CompanyRouteAccess> {
  const valid = options.filter((option) => isRoleMatrixModule(option.moduleKey));
  let last: CompanyRouteAccess | null = null;
  for (const option of valid) {
    const access = await authorizeCompanyRoute({
      moduleKey: option.moduleKey as RoleMatrixModuleKey,
      action: option.action,
      feature: option.feature,
    });
    if (access.success) return access;
    last = access;
    if (access.response.status !== 403) return access;
    const body = (await access.response.clone().json().catch(() => null)) as { message?: string } | null;
    if (body?.message !== "Forbidden") return access;
  }
  if (!last) throw new Error("authorizeCompanyRouteAny needs at least one role-matrix module");
  return last;
}
