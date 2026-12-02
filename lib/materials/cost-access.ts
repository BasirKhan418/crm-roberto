/**
 * M06-D5: one money rule for every M06 payload (material purchase prices, movement unit costs, PO money,
 * overview totals): visible with catalogue:manage OR projectFinancials:view, like the catalogue cost price (M03-D66).
 * Server-side only; responses go through stripMoney() (lib/projects/financial-mask.ts) when this is false.
 */
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

export async function canViewMaterialCost(auth: Pick<Granted, "companyId" | "user" | "company">): Promise<boolean> {
  const catalogue = await getEffectiveModulePermissions({
    companyId: auth.companyId,
    role: auth.user.role,
    moduleKey: "catalogue",
    featureFlags: auth.company.featureFlags,
  });
  if (catalogue.canManage) return true;
  return canViewProjectFinancials(auth);
}
