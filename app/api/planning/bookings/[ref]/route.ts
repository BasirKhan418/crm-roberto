import { NextRequest, NextResponse } from "next/server";

import { deleteBooking, updateBooking } from "@/db/repository/planner-bookings";
import { userLocale } from "@/lib/calendar/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateBookingSchema } from "@/validators/planning-resources.schema";

type RouteParams = { params: Promise<{ ref: string }> };

/**
 * PATCH /api/planning/bookings/[ref] (planning:edit): move (days / hours), edit, reassign one person or change the
 * resources of "assignment:<id>", "booking:<id>" or "batch:<batchId>". 409 { conflicts[] } when the new slot is taken.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { ref } = await params;
    const parsed = updateBookingSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateBooking({ companyId: auth.companyObjectId, actorId: auth.user.id, ref: decodeURIComponent(ref), input: parsed.data, ipAddress: getClientIp(request), locale: userLocale(auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data });
  } catch (error) {
    return internalError("PATCH /api/planning/bookings/[ref]", error);
  }
}

/** DELETE /api/planning/bookings/[ref] (planning:delete): cancels the rows (the planned people are notified). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "delete", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { ref } = await params;
    const result = await deleteBooking({ companyId: auth.companyObjectId, actorId: auth.user.id, ref: decodeURIComponent(ref), ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data });
  } catch (error) {
    return internalError("DELETE /api/planning/bookings/[ref]", error);
  }
}
