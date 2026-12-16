import { NextRequest, NextResponse } from "next/server";

import { workshopAvailability } from "@/db/repository/workshop";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { workshopAvailabilityQuerySchema } from "@/validators/workshop.schema";

/**
 * GET /api/workshop/availability?from=&to=&exceptProjectId=&exceptEventId= (projects:view): what already occupies the
 * workshop resources and the mechanics in that period (repair orders, appointments, approved absences). The forms warn
 * about overlaps; nothing is refused (automotive requirements §5).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view" });
    if (!auth.success) return auth.response;
    const parsed = workshopAvailabilityQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const availability = await workshopAvailability({ companyId: auth.companyObjectId, ...parsed.data });
    return NextResponse.json({ success: true, ...availability });
  } catch (error) {
    return internalError("GET /api/workshop/availability", error);
  }
}
