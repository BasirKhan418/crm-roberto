import { NextRequest, NextResponse } from "next/server";

import { countAbsenceDays } from "@/db/repository/absence";
import { absenceActorOf } from "@/lib/absences/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { absenceDaysQuerySchema } from "@/validators/absence.schema";

/**
 * GET /api/absences/days?startDate&endDate&halfDayStart&halfDayEnd&userId (absences:view): working days of a period, for
 * the caller or (team scope) another member: their own week, without the public holidays.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "absences", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = absenceDaysQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { userId = auth.user.id, ...span } = parsed.data;
    if (userId !== auth.user.id && !absenceActorOf(auth).canSeeTeam) return NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 });
    return NextResponse.json({ success: true, days: await countAbsenceDays(auth.companyObjectId, userId, span) });
  } catch (error) {
    return internalError("GET /api/absences/days", error);
  }
}
