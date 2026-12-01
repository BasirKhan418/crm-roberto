import { NextRequest, NextResponse } from "next/server";

import { createShareLink, listShareLinks } from "@/db/repository/share-link";
import { appBaseUrl } from "@/lib/app-url";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { documentAccessOf } from "@/lib/documents/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { SHARE_ROUTE_AUTH, shareResourceDenied } from "@/lib/share/http";
import { buildShareUrl } from "@/lib/share/token";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createShareLinkSchema, shareLinkListQuerySchema } from "@/validators/share.schema";

/** GET /api/share-links?resourceType&resourceId (documents:view + the resource's module): the links, never the tokens. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute(SHARE_ROUTE_AUTH);
    if (!auth.success) return auth.response;
    const parsed = shareLinkListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const denied = await shareResourceDenied(auth, parsed.data.resourceType);
    if (denied) return denied;
    const result = await listShareLinks({ companyId: auth.companyObjectId, scope: auth.tenant, documentAccess: await documentAccessOf(auth), query: parsed.data });
    if (!result) return NextResponse.json({ success: false, message: createI18nKey("share.resourceNotFound") }, { status: 404 });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/share-links", error);
  }
}

/**
 * POST /api/share-links (documents:view + documents:create for a document version, quotes:view for a quote PDF,
 * invoices:view for an invoice PDF) → 201 { item, url }. The URL (with the raw token) is returned only here.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute(SHARE_ROUTE_AUTH);
    if (!auth.success) return auth.response;
    const parsed = createShareLinkSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const denied = await shareResourceDenied(auth, parsed.data.resourceType);
    if (denied) return denied;
    const result = await createShareLink({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      documentAccess: await documentAccessOf(auth),
      userId: auth.user.id,
      input: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    const url = buildShareUrl(appBaseUrl(request.nextUrl.origin), result.data.token);
    return NextResponse.json({ success: true, item: { ...result.data.link, url } }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return internalError("POST /api/share-links", error);
  }
}
