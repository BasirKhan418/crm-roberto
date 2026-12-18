import { NextRequest, NextResponse } from "next/server";

import { listFleet } from "@/db/repository/company-fleet";
import { userLocale } from "@/lib/calendar/http";
import { authorizeFleetView } from "@/lib/fleet/http";
import { internalError } from "@/lib/projects/http";

/**
 * GET /api/fleet (planning:view, ?archived=true for archived ones too): the company's vehicles, machinery, equipment,
 * tools and spaces with what is using them right now and their cover photo. Fleet & equipment (client request
 * 18 Dec 2026). Records are created and edited through /api/workshop/resources.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeFleetView();
    if (!auth.success) return auth.response;
    const items = await listFleet({ companyId: auth.companyObjectId, includeArchived: request.nextUrl.searchParams.get("archived") === "true", locale: userLocale(auth) });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("GET /api/fleet", error);
  }
}
