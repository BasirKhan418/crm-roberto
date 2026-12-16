import { NextRequest, NextResponse } from "next/server";

import { getMaintenancePresets, saveMaintenancePresets } from "@/db/repository/vehicle";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { maintenancePresetsSchema } from "@/validators/vehicle.schema";

/**
 * Garages (automotive requirements §13): the maintenance intervals the garage confirmed, per reminder type.
 * GET (clients:view): the reminder form proposes them. PUT (settings:manage): Settings → Maintenance.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    return NextResponse.json({ success: true, presets: await getMaintenancePresets(auth.companyObjectId) });
  } catch (error) {
    return internalError("GET /api/vehicles/maintenance-presets", error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const parsed = maintenancePresetsSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const presets = await saveMaintenancePresets({ companyId: auth.companyObjectId, userId: auth.user.id, input: parsed.data });
    return NextResponse.json({ success: true, presets });
  } catch (error) {
    return internalError("PUT /api/vehicles/maintenance-presets", error);
  }
}
