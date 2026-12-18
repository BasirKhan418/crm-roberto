import { NextRequest, NextResponse } from "next/server";

import { cancelAbsence } from "@/db/repository/absence";
import { absenceActorOf } from "@/lib/absences/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { reviewAbsenceSchema } from "@/validators/absence.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/absences/[id]/cancel {note?} (absences:create, feature businessCenter): the owner while pending, or a
 * manager (absences:manage) while pending or approved (a note is required for an approved one). Others: 403 when
 * they can see the request, 404 otherwise; rejected / cancelled → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "absences", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = reviewAbsenceSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    const result = await cancelAbsence({ companyId: auth.companyObjectId, actor: absenceActorOf(auth), id, note: parsed.data.note, ipAddress: getClientIp(request) });
    if (!result.success) {
      if (result.code) return NextResponse.json({ success: false, message: result.message, code: result.code }, { status: result.status });
      return failureResponse(result);
    }
    return NextResponse.json({ success: true, item: result.data.item });
  } catch (error) {
    return internalError("POST /api/absences/[id]/cancel", error);
  }
}
