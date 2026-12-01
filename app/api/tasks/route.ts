import { NextRequest, NextResponse } from "next/server";

import { createTask, listTasks } from "@/db/repository/task";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { customFieldListConditions, customFieldsForCreate } from "@/lib/custom-fields/route-helpers";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { taskAccessOf } from "@/lib/tasks/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createTaskSchema, taskListQueryInput, taskListQuerySchema } from "@/validators/task.schema";

/** GET /api/tasks (tasks:view, feature businessCenter): visible tasks (assigneeId=me, overdue=true, filters, cf.*). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;

    const params = request.nextUrl.searchParams;
    const parsed = taskListQuerySchema.safeParse(taskListQueryInput(params));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const cf = await customFieldListConditions({ companyId: auth.companyId, entity: "task", searchParams: params });
    if (!cf.ok) return cf.response;

    const result = await listTasks({ companyId: auth.companyObjectId, access: taskAccessOf(auth), query: parsed.data, customFilters: cf.conditions });
    return NextResponse.json({ success: true, items: stripFinancials("task", result.items, false), pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/tasks", error);
  }
}

/** POST /api/tasks (tasks:create). Without tasks:manage, standard users and technicians assign only themselves (403). */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;

    const parsed = createTaskSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const cf = await customFieldsForCreate({ companyId: auth.companyId, entity: "task", input: parsed.data.customFields });
    if (!cf.ok) return cf.response;

    const result = await createTask({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: taskAccessOf(auth),
      input: parsed.data,
      customFields: cf.value,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("task", result.data, false) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/tasks", error);
  }
}
