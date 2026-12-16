import { NextRequest, NextResponse } from "next/server";

import { lookupVehicle } from "@/db/repository/vehicle";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { vehicleLookupQuerySchema } from "@/validators/vehicle.schema";

/**
 * GET /api/vehicles/lookup?plate=&vin=&exceptId= (clients:view): the active vehicle of the company with this plate or
 * VIN (VIN first), or null. The vehicle form asks while typing, so a known vehicle is opened instead of duplicated
 * (automotive requirements §3 and §4).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    const parsed = vehicleLookupQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const existing = await lookupVehicle({ companyId: auth.companyObjectId, scope: auth.tenant, ...parsed.data });
    return NextResponse.json({ success: true, existing });
  } catch (error) {
    return internalError("GET /api/vehicles/lookup", error);
  }
}
