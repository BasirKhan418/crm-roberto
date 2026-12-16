import { NextRequest, NextResponse } from "next/server";

import { claimPortalView, customerPortalView, resolvePortalAccess } from "@/db/repository/portal";
import { appBaseUrl } from "@/lib/app-url";
import { PORTAL_NO_STORE_HEADERS, portalNotFound, portalRateLimited } from "@/lib/garage/portal-http";
import { createI18nKey } from "@/lib/i18n/messages";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * GET /api/portal/[token] (public-token, automotive requirements §18): the customer portal (vehicles, repair-order
 * progress, quotes, additional work, invoices, reminders) or the insurer / expert view of one claim (shared documents
 * only). Unknown, expired and revoked links all answer the same 404; 60 requests / 10 min per IP + token.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token: raw } = await params;
    const token = decodeURIComponent(raw ?? "");
    const limited = await portalRateLimited(request, token);
    if (limited) return limited;
    const access = await resolvePortalAccess(token, { count: true });
    if (!access) return portalNotFound();
    const item = access.kind === "customer" ? await customerPortalView(access, appBaseUrl(request.nextUrl.origin)) : await claimPortalView(access);
    if (!item) return portalNotFound();
    return NextResponse.json({ success: true, item }, { headers: PORTAL_NO_STORE_HEADERS });
  } catch (error) {
    console.error("[GET /api/portal/[token]]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500, headers: PORTAL_NO_STORE_HEADERS });
  }
}
