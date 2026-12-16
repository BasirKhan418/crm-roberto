import { NextRequest, NextResponse } from "next/server";

import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { createRepairOrderFromAppointment } from "@/lib/garage/appointments";
import { failureResponse, internalError, projectAccessOf } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/calendar/[id]/repair-order (projects:create): the repair order of a workshop appointment (garages,
 * automotive requirements §5). 409 garage.appointments.errors.alreadyLinked (with `projectId`) when it already has one.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await createRepairOrderFromAppointment({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: projectAccessOf(auth),
      eventId: id,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    const canView = await canViewProjectFinancials(auth);
    return NextResponse.json({ success: true, item: stripFinancials("project", result.data, canView) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/calendar/[id]/repair-order", error);
  }
}
