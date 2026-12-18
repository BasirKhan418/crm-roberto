import { NextRequest, NextResponse } from "next/server";

import { reopenCompletionReservation, resolveCompletionReservation } from "@/db/repository/completion-report";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { COMPLETION_MODULE, completionActorOf, completionGate } from "@/lib/construction/completion-http";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; reportId: string; reservationId: string }> };

/**
 * PATCH /api/projects/[id]/completion-reports/[reportId]/reservations/[reservationId]/resolve (completion:manage,
 * project access): records resolvedAt / resolvedBy on a reservation of a SIGNED report. The signed PDF and its sha256
 * never change. 404 unknown reservation, 409 not signed / already resolved.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reportId, reservationId } = await params;
    const gate = await completionGate(auth, id, { write: "reservation" });
    if (!gate.ok) return gate.response;
    const result = await resolveCompletionReservation({ companyId: auth.companyObjectId, project: gate.project, reportId, reservationId, actor: await completionActorOf(auth, request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/completion-reports/[reportId]/reservations/[reservationId]/resolve", error);
  }
}

/**
 * DELETE …/reservations/[reservationId]/resolve (completion:manage, project access) — client report 16 Dec 2026:
 * undoes « Marquer comme levée » (the reservation is open again). 404 unknown reservation, 409 not signed / not lifted.
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reportId, reservationId } = await params;
    const gate = await completionGate(auth, id, { write: "reservation" });
    if (!gate.ok) return gate.response;
    const result = await reopenCompletionReservation({ companyId: auth.companyObjectId, project: gate.project, reportId, reservationId, actor: await completionActorOf(auth, request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/completion-reports/[reportId]/reservations/[reservationId]/resolve", error);
  }
}
