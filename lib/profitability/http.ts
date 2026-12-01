/**
 * M03/B6: shared helpers of the profitability routes (authorized on projectFinancials:view).
 */
import type { ProjectAccess } from "@/db/repository/project";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** Project visibility of the caller: the authorization was on projectFinancials, so projects:manage is looked up. */
export async function profitabilityProjectAccess(auth: Granted): Promise<ProjectAccess> {
  const projects = await getEffectiveModulePermissions({
    companyId: auth.companyId,
    role: auth.user.role,
    moduleKey: "projects",
    featureFlags: auth.company.featureFlags,
  });
  return { userId: auth.user.id, role: String(auth.user.role ?? ""), canManage: projects.canManage };
}
