import { NextRequest, NextResponse } from "next/server";

import { findCompanyShareLink, revokeShareLink } from "@/db/repository/share-link";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { SHARE_ROUTE_AUTH, shareResourceDenied } from "@/lib/share/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string }> };

/** DELETE /api/share-links/[id] (documents:view + the resource's module): revokes the link immediately (audited). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute(SHARE_ROUTE_AUTH);
    if (!auth.success) return auth.response;
    const { id } = await params;
    const link = await findCompanyShareLink({ companyId: auth.companyObjectId, id });
    if (!link) return NextResponse.json({ success: false, message: createI18nKey("share.notFound") }, { status: 404 });
    const denied = await shareResourceDenied(auth, link.resourceType);
    if (denied) return denied;
    const item = await revokeShareLink({ companyId: auth.companyObjectId, link, userId: auth.user.id, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("DELETE /api/share-links/[id]", error);
  }
}
