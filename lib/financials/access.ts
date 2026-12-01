/**
 * M03/B1: whether the caller may see project money (projectFinancials:view, role matrix + overrides).
 * Server-side only; responses are stripped with stripFinancials() when this is false.
 */
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import type { CompanyFeatureFlags } from "@/lib/company-features";

export async function canViewProjectFinancials(auth: {
  companyId: string;
  user: { role?: string | null };
  company: { featureFlags: CompanyFeatureFlags };
}): Promise<boolean> {
  if (!auth.company.featureFlags.businessCenter) return false;
  const permissions = await getEffectiveModulePermissions({
    companyId: auth.companyId,
    role: auth.user.role,
    moduleKey: "projectFinancials",
    featureFlags: auth.company.featureFlags,
  });
  return permissions.canView;
}
