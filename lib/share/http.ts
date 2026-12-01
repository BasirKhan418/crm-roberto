/**
 * M03/B5: permission helper of the share-link routes (M03-D35): every route authorizes documents:view (feature
 * businessCenter); the resource type then needs its own module permission (documents:create, quotes:view or
 * invoices:view), else 403.
 */
import { NextResponse } from "next/server";

import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import { SHARE_RESOURCE_PERMISSION, type ShareResourceType } from "@/lib/share/token";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

export async function shareResourceDenied(auth: Granted, resourceType: ShareResourceType): Promise<NextResponse | null> {
  const required = SHARE_RESOURCE_PERMISSION[resourceType];
  const permissions = await getEffectiveModulePermissions({
    companyId: auth.companyId,
    role: auth.user.role,
    moduleKey: required.moduleKey,
    featureFlags: auth.company.featureFlags,
  });
  const allowed = required.action === "create" ? permissions.canCreate : permissions.canView;
  return allowed ? null : NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 });
}

export const SHARE_ROUTE_AUTH = { moduleKey: "documents", action: "view", feature: "businessCenter" } as const;
