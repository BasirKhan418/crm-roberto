import { NextRequest, NextResponse } from "next/server";

import { reviewAbsence } from "@/db/repository/absence";
import { absenceActorOf } from "@/lib/absences/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { reviewAbsenceSchema } from "@/validators/absence.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/absences/[id]/approve {note?} (absences:manage, feature businessCenter): pending → approved. Reviewing one's
 * own request → 403; any other status → 409 invalid_transition. The requester gets an in-app + push + email notice.
 * Response conflicts[]: the site assignments the absence overlaps (managers are notified too).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "absences", action: "manage", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = reviewAbsenceSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    const result = await reviewAbsence({
      companyId: auth.companyObjectId,
      actor: absenceActorOf(auth),
      id,
      decision: "approved",
      note: parsed.data.note,
      featureFlags: auth.company.featureFlags,
      ipAddress: getClientIp(request),
    });
    if (!result.success) {
      if (result.code) return NextResponse.json({ success: false, message: result.message, code: result.code }, { status: result.status });
      return failureResponse(result);
    }
    return NextResponse.json({ success: true, item: result.data.item, conflicts: result.data.conflicts });
  } catch (error) {
    return internalError("POST /api/absences/[id]/approve", error);
  }
}
