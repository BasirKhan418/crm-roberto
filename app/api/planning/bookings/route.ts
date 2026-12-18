import { NextRequest, NextResponse } from "next/server";

import { createBooking } from "@/db/repository/planner-bookings";
import { userLocale } from "@/lib/calendar/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createBookingSchema } from "@/validators/planning-resources.schema";

/**
 * POST /api/planning/bookings (planning:create): one booking of several people, a team and / or resources (spec §4.4).
 * 201 { batchId, assignmentIds, reservationId }; 409 { conflicts[] } when anyone or anything is already taken (nothing
 * is saved then).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = createBookingSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createBooking({ companyId: auth.companyObjectId, actorId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request), locale: userLocale(auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/planning/bookings", error);
  }
}
