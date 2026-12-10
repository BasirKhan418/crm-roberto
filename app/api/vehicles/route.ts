import { NextRequest, NextResponse } from "next/server";

import { createVehicle, listVehicles } from "@/db/repository/vehicle";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { createVehicleSchema, vehicleListQuerySchema } from "@/validators/vehicle.schema";

/**
 * Garage sector. GET /api/vehicles (clients:view): the company's vehicles, filtered by client (`clientId`), by plate /
 * make / model / VIN (`q`), archived ones with `archived=true`. POST (clients:edit): a vehicle for one of the clients.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    const parsed = vehicleListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const items = await listVehicles({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      clientId: parsed.data.clientId,
      q: parsed.data.q,
      archived: parsed.data.archived === "true",
      limit: parsed.data.limit,
    });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("GET /api/vehicles", error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "edit" });
    if (!auth.success) return auth.response;
    const parsed = createVehicleSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createVehicle({ companyId: auth.companyObjectId, scope: auth.tenant, userId: auth.user.id, input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/vehicles", error);
  }
}
