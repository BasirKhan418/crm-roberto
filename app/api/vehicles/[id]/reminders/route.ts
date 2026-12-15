import { NextRequest, NextResponse } from "next/server";

import { createVehicleReminder, getVehicle, listVehicleReminders } from "@/db/repository/vehicle";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { buildValidationError } from "@/utils/api/validation";
import { createVehicleReminderSchema } from "@/validators/vehicle.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/vehicles/[id]/reminders (clients:view): maintenance reminders, open first (soonest), then done. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    // Unknown or another company's vehicle: 404, like the vehicle itself (not an empty list).
    const vehicle = await getVehicle({ companyId: auth.companyObjectId, scope: auth.tenant, id });
    if (!vehicle) return NextResponse.json({ success: false, message: createI18nKey("vehicles.errors.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, items: await listVehicleReminders({ companyId: auth.companyObjectId, vehicleId: id }) });
  } catch (error) {
    return internalError("GET /api/vehicles/[id]/reminders", error);
  }
}

/** POST /api/vehicles/[id]/reminders (clients:edit): servicing, inspection, tyres or other; recurring with an interval. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "edit" });
    if (!auth.success) return auth.response;
    const parsed = createVehicleReminderSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    const result = await createVehicleReminder({ companyId: auth.companyObjectId, userId: auth.user.id, vehicleId: id, input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/vehicles/[id]/reminders", error);
  }
}
