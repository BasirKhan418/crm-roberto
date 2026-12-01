import { NextRequest, NextResponse } from "next/server";

import { getCalendarFeedStatus, issueCalendarFeedToken, revokeCalendarFeedToken } from "@/db/repository/calendar";
import { appBaseUrl } from "@/lib/app-url";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

/** GET /api/calendar/feed-token (calendar:view): whether the caller has an ICS subscription (never the token). */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "calendar", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const status = await getCalendarFeedStatus({ companyId: auth.companyObjectId, userId: auth.user.id });
    return NextResponse.json({ success: true, item: { active: status.active, createdAt: status.createdAt } });
  } catch (error) {
    return internalError("GET /api/calendar/feed-token", error);
  }
}

/** POST /api/calendar/feed-token (calendar:view): new token (replaces the previous one); the URL is returned once. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "calendar", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const issued = await issueCalendarFeedToken({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) });
    const url = `${appBaseUrl(request.nextUrl.origin)}/api/calendar/ics/${issued.token}`;
    return NextResponse.json({ success: true, item: { url, createdAt: issued.createdAt } }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return internalError("POST /api/calendar/feed-token", error);
  }
}

/** DELETE /api/calendar/feed-token (calendar:view): revokes the subscription (the feed URL answers 404 at once). */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "calendar", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const revoked = await revokeCalendarFeedToken({ companyId: auth.companyObjectId, userId: auth.user.id, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true, item: { revoked } });
  } catch (error) {
    return internalError("DELETE /api/calendar/feed-token", error);
  }
}
