import { NextRequest, NextResponse } from "next/server";

import { portalAmendmentSignUrl, resolvePortalAccess } from "@/db/repository/portal";
import { PORTAL_NO_STORE_HEADERS, portalNotFound, portalRateLimited } from "@/lib/garage/portal-http";
import { createI18nKey } from "@/lib/i18n/messages";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ token: string; amendmentId: string }> };

/**
 * POST /api/portal/[token]/amendments/[amendmentId] (public-token): opens the signing page of additional work waiting
 * for the customer's approval. A fresh signing link replaces the e-mailed one; the signature itself is the existing
 * flow (/amendment/[token]), so unapproved work never becomes billable.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { token: raw, amendmentId } = await params;
    const token = decodeURIComponent(raw ?? "");
    const limited = await portalRateLimited(request, token);
    if (limited) return limited;
    const access = await resolvePortalAccess(token);
    if (!access) return portalNotFound();
    const url = await portalAmendmentSignUrl(access, amendmentId);
    if (!url) return portalNotFound();
    return NextResponse.json({ success: true, url }, { headers: PORTAL_NO_STORE_HEADERS });
  } catch (error) {
    console.error("[POST /api/portal/[token]/amendments/[amendmentId]]", error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500, headers: PORTAL_NO_STORE_HEADERS });
  }
}
