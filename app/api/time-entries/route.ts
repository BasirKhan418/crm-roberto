import { NextRequest, NextResponse } from "next/server";

import { createTimeEntry, listTimeEntries, type TimeEntryTotals } from "@/db/repository/time-entry";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { timeEntryAccessOf } from "@/lib/time-entries/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createTimeEntrySchema, timeEntryListQuerySchema } from "@/validators/time-entry.schema";

/** Totals without any cost information (hours only), for callers without projectFinancials:view. */
function stripTotalsCost(totals: TimeEntryTotals) {
  return {
    hours: totals.hours,
    byUser: totals.byUser.map((row) => ({ userId: row.userId, userName: row.userName, hours: row.hours })),
  };
}

/**
 * GET /api/time-entries?projectId&userId=me|<id>&from&to&page&limit (projects:view): own entries, or everyone's
 * with projects:manage → `{success, items, pagination, totals}`. Cost fields need projectFinancials.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = timeEntryListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await listTimeEntries({ companyId: auth.companyObjectId, access: timeEntryAccessOf(auth), query: parsed.data });
    if (!result.success) return failureResponse(result);
    const canView = await canViewProjectFinancials(auth);
    return NextResponse.json({
      success: true,
      items: stripFinancials("timeEntry", result.data.items, canView),
      pagination: result.data.pagination,
      // Client report 17 Dec 2026 (R1): the totals' costs only reach users with projectFinancials:view.
      totals: canView ? result.data.totals : stripTotalsCost(result.data.totals),
    });
  } catch (error) {
    return internalError("GET /api/time-entries", error);
  }
}

/** POST /api/time-entries (projects:edit; another user's entry needs projects:manage) → 201. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = createTimeEntrySchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createTimeEntry({ companyId: auth.companyObjectId, access: timeEntryAccessOf(auth), input: parsed.data, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("timeEntry", result.data, await canViewProjectFinancials(auth)) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/time-entries", error);
  }
}
