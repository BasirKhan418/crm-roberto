import { NextResponse } from "next/server";

import { listTaskAssignees } from "@/db/repository/task";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import "@/lib/tasks/http";

/**
 * GET /api/tasks/assignees (tasks:view, feature businessCenter) → {success, items:[{_id, name}]}: the people a
 * task can be assigned or delegated to (M03-D55). GET /api/settings/users needs users:view, which
 * technicians and standard users do not have, yet they delegate their own tasks.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const items = await listTaskAssignees(auth.companyObjectId);
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("GET /api/tasks/assignees", error);
  }
}
