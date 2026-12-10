import { NextRequest, NextResponse } from "next/server";

import { deleteVehicleReminder, updateVehicleReminder } from "@/db/repository/vehicle";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { updateVehicleReminderSchema } from "@/validators/vehicle.schema";

type RouteParams = { params: Promise<{ id: string; reminderId: string }> };

/**
 * PATCH /api/vehicles/[id]/reminders/[reminderId] (clients:edit): edit; `action: "complete"` (creates the next one
 * when recurring, answered as `next`), `"cancel"`, `"reopen"`.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "edit" });
    if (!auth.success) return auth.response;
    const parsed = updateVehicleReminderSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id, reminderId } = await params;
    const result = await updateVehicleReminder({ companyId: auth.companyObjectId, userId: auth.user.id, vehicleId: id, reminderId, input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data.reminder, next: result.data.next });
  } catch (error) {
    return internalError("PATCH /api/vehicles/[id]/reminders/[reminderId]", error);
  }
}

/** DELETE (clients:edit). */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "edit" });
    if (!auth.success) return auth.response;
    const { id, reminderId } = await params;
    const result = await deleteVehicleReminder({ companyId: auth.companyObjectId, vehicleId: id, reminderId });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalError("DELETE /api/vehicles/[id]/reminders/[reminderId]", error);
  }
}
