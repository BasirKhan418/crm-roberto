import { NextRequest, NextResponse } from "next/server";

import { revokePortalAccess } from "@/db/repository/portal";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { failureResponse, internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string; accessId: string }> };

/** DELETE /api/clients/[id]/portal/[accessId] (clients:edit, garages): revokes a customer portal link (kept for audit). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "edit" });
    if (!auth.success) return auth.response;
    if (!(await usesVehiclesCompany(auth.companyObjectId))) return NextResponse.json({ success: false, message: createI18nKey("garage.portal.errors.notFound") }, { status: 404 });
    const { id, accessId } = await params;
    const revoked = await revokePortalAccess({ companyId: auth.companyObjectId, target: { kind: "customer", clientId: id }, accessId, userId: auth.user.id, ip: getClientIp(request) });
    if (!revoked.success) return failureResponse(revoked);
    return NextResponse.json({ success: true, item: revoked.data });
  } catch (error) {
    return internalError("DELETE /api/clients/[id]/portal/[accessId]", error);
  }
}
