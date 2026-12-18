import { NextRequest, NextResponse } from "next/server";

import { createAbsence, listAbsences } from "@/db/repository/absence";
import { absenceActorOf } from "@/lib/absences/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { getClientIp } from "@/utils/api/request";
import { absenceListQuerySchema, createAbsenceSchema } from "@/validators/absence.schema";

/**
 * GET /api/absences?scope=mine|team&status&type&from&to&userId&page&limit (absences:view, feature businessCenter).
 * "mine" = the caller's own requests; "team" needs absences:manage or view-only access (M05-D2), else 403.
 * Pending first, then by start date (newest first).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "absences", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = absenceListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const actor = absenceActorOf(auth);
    if (parsed.data.scope === "team" && !actor.canSeeTeam) {
      return NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 });
    }
    const result = await listAbsences({ companyId: auth.companyObjectId, actor, query: parsed.data });
    return NextResponse.json({ success: true, items: result.items, pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/absences", error);
  }
}

/**
 * POST /api/absences (absences:create, feature businessCenter): requests an absence for the caller, or (absences:manage)
 * for another member via `userId`. A manager may record someone's sickness as approved directly (status "approved");
 * any other status in the body is ignored. Overlapping pending/approved request of the same person → 409 absence_overlap.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "absences", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = createAbsenceSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createAbsence({
      companyId: auth.companyObjectId,
      actor: absenceActorOf(auth),
      input: parsed.data,
      featureFlags: auth.company.featureFlags,
      ipAddress: getClientIp(request),
    });
    if (!result.success) {
      if (result.code) return NextResponse.json({ success: false, message: result.message, code: result.code }, { status: result.status });
      return failureResponse(result);
    }
    return NextResponse.json({ success: true, item: result.data.item, conflicts: result.data.conflicts }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/absences", error);
  }
}

