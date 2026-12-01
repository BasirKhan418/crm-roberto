import { NextRequest, NextResponse } from "next/server";

import { getTaskSupervision } from "@/db/repository/task";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { stripFinancials } from "@/lib/financials/strip";
import { internalError } from "@/lib/projects/http";
import "@/lib/tasks/http";
import { buildValidationError } from "@/utils/api/validation";
import { taskSupervisionQuerySchema } from "@/validators/task.schema";

/**
 * GET /api/tasks/supervision?from&to (tasks:manage): per-user open / in progress / blocked / overdue /
 * due today / done in period (Europe/Luxembourg days) + the 50 oldest overdue tasks.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "manage", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = taskSupervisionQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await getTaskSupervision({ companyId: auth.companyObjectId, from: parsed.data.from, to: parsed.data.to });
    return NextResponse.json({ success: true, item: { ...result, overdue: stripFinancials("task", result.overdue, false) } });
  } catch (error) {
    return internalError("GET /api/tasks/supervision", error);
  }
}
