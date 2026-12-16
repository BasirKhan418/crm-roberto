import { NextResponse } from "next/server";

import { garageDashboard } from "@/db/repository/garage-dashboard";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import type { PermissionModuleKey } from "@/lib/permissions";
import { accessibleProjectIds } from "@/lib/projects/access";
import { internalError } from "@/lib/projects/http";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

/**
 * GET /api/dashboard/garage (company-self, garage trades) → `{success, dashboard}`: workshop indicators (§17). Each
 * part needs `view` on its module (null otherwise); repair orders, additional work and appointments also need the
 * Business Center. Field staff count only their own orders. Counts only, no money. Other trades: 404.
 */
export async function GET() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });
    const { featureFlags } = auth.company;
    const permissions = (moduleKey: PermissionModuleKey) => getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey, featureFlags });
    const [projects, amendments, calendar, quotes, invoices, clients] = await Promise.all([
      permissions("projects"),
      permissions("amendments"),
      permissions("calendar"),
      permissions("quotes"),
      permissions("invoices"),
      permissions("clients"),
    ]);
    const business = Boolean(featureFlags.businessCenter) && !auth.entitlements.hiddenModuleKeys.includes("businessCenter");
    const projectIds = await accessibleProjectIds({ companyId: auth.companyObjectId, userId: auth.user.id, role: auth.user.role });
    const dashboard = await garageDashboard({
      companyId: auth.companyObjectId,
      projectIds,
      userId: auth.user.id,
      can: {
        projects: business && projects.canView,
        amendments: business && amendments.canView && featureFlags.construction === true,
        calendar: business && calendar.canView,
        quotes: quotes.canView,
        invoices: invoices.canView,
        vehicles: clients.canView,
      },
    });
    return NextResponse.json({ success: true, dashboard });
  } catch (error) {
    return internalError("GET /api/dashboard/garage", error);
  }
}
