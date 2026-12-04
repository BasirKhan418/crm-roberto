import { NextResponse } from "next/server";

import { countMyOpenTasks } from "@/db/repository/task";
import { BUSINESS_CENTER_NAV, type BusinessCenterNavItem } from "@/lib/business-center/nav";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

/**
 * GET /api/sidebar (company-self) → `{success, items}`: the Business Center entries the caller may open
 * (feature businessCenter + view on the module), the Tasks entry with the caller's open/overdue badge.
 * The other sidebar entries keep their existing rules (canAccessCrmPath + /api/sidebar/badges).
 */
export async function GET() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    // M09/B5: a module the company hid (hidden ≠ disabled) leaves the menu; its API stays allowed.
    if (!auth.company.featureFlags.businessCenter || auth.entitlements.hiddenModuleKeys.includes("businessCenter")) {
      return NextResponse.json({ success: true, items: [] });
    }

    const permissions = await Promise.all(
      BUSINESS_CENTER_NAV.map((entry) =>
        getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: entry.moduleKey, featureFlags: auth.company.featureFlags })
      )
    );
    const visible = BUSINESS_CENTER_NAV.filter((_, index) => permissions[index].canView);
    const items: BusinessCenterNavItem[] = await Promise.all(
      visible.map(async (entry) =>
        entry.key === "tasks"
          ? { key: entry.key, url: entry.url, badge: await countMyOpenTasks({ companyId: auth.companyObjectId, userId: auth.user.id }) }
          : { key: entry.key, url: entry.url }
      )
    );
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("GET /api/sidebar", error);
  }
}
