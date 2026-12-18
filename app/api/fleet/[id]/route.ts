import { NextRequest, NextResponse } from "next/server";

import { getFleetItem } from "@/db/repository/company-fleet";
import { userLocale } from "@/lib/calendar/http";
import { authorizeFleetView } from "@/lib/fleet/http";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/fleet/[id] (planning:view): the record, what uses it now, its bookings of the next 60 days, documents and photos. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeFleetView();
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await getFleetItem({ companyId: auth.companyObjectId, id, locale: userLocale(auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data });
  } catch (error) {
    return internalError("GET /api/fleet/[id]", error);
  }
}
