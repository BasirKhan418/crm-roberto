import { NextResponse } from "next/server";

import { listMyDueTasks } from "@/db/repository/task";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { stripFinancials } from "@/lib/financials/strip";
import { internalError } from "@/lib/projects/http";

/**
 * GET /api/dashboard/today-tasks (tasks:view, businessCenter) → `{success, items, total}`: the caller's open tasks
 * due today or overdue (Europe/Luxembourg), top 10, oldest due date first. No money.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const result = await listMyDueTasks({ companyId: auth.companyObjectId, userId: auth.user.id, limit: 10 });
    return NextResponse.json({ success: true, items: stripFinancials("task", result.items, false), total: result.total });
  } catch (error) {
    return internalError("GET /api/dashboard/today-tasks", error);
  }
}
