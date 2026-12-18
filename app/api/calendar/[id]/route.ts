import { NextRequest, NextResponse } from "next/server";

import { softDeleteCalendarEvent, updateCalendarEvent } from "@/db/repository/calendar";
import { calendarAccessOf, userLocale } from "@/lib/calendar/http";
import { sendAppointmentConfirmation } from "@/lib/garage/appointments";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateCalendarEventSchema, type UpdateCalendarEventInput } from "@/validators/calendar.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** PATCH /api/calendar/[id] (calendar:edit; the creator or calendar:manage, else 403). */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "calendar", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateCalendarEventSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateCalendarEvent({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: await calendarAccessOf(auth),
      id,
      input: parsed.data as UpdateCalendarEventInput,
      ipAddress: getClientIp(request),
      locale: userLocale(auth),
    });
    if (!result.success) return failureResponse(result);
    // Garage (automotive requirements §5): optional (re)confirmation email to the appointment's customer.
    const confirmation = (parsed.data as { notifyCustomer?: boolean }).notifyCustomer
      ? await sendAppointmentConfirmation({ companyId: auth.companyObjectId, scope: auth.tenant, eventId: result.data._id, userId: auth.user.id })
      : null;
    return NextResponse.json({ success: true, item: result.data, ...(confirmation ? { confirmation } : {}) });
  } catch (error) {
    return internalError("PATCH /api/calendar/[id]", error);
  }
}

/** DELETE /api/calendar/[id] (calendar:delete; the creator or calendar:manage): soft delete. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "calendar", action: "delete", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await softDeleteCalendarEvent({ companyId: auth.companyObjectId, access: await calendarAccessOf(auth), id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/calendar/[id]", error);
  }
}
