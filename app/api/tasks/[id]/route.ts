import { NextRequest, NextResponse } from "next/server";

import { getTask, softDeleteTask, updateTask } from "@/db/repository/task";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { customFieldsForUpdate } from "@/lib/custom-fields/route-helpers";
import { stripFinancials } from "@/lib/financials/strip";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { taskAccessOf } from "@/lib/tasks/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateTaskSchema, type UpdateTaskInput } from "@/validators/task.schema";

type RouteParams = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ success: false, message: createI18nKey("tasks.notFound") }, { status: 404 });

/** GET /api/tasks/[id] (tasks:view): task with comments, delegations, related record and user names. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const task = await getTask({ companyId: auth.companyObjectId, scope: auth.tenant, access: taskAccessOf(auth), id });
    if (!task) return notFound();
    return NextResponse.json({ success: true, item: stripFinancials("task", task, false) });
  } catch (error) {
    return internalError("GET /api/tasks/[id]", error);
  }
}

/** PATCH /api/tasks/[id] (tasks:edit). Status: POST /status. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateTaskSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const data = parsed.data as UpdateTaskInput;

    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: "task", scope: auth.tenant, id, input: data.customFields });
    if (!cf.ok) return cf.response;
    const input = { ...data };
    delete input.customFields;

    const result = await updateTask({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: taskAccessOf(auth),
      id,
      input,
      customFields: cf.value,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("task", result.data, false) });
  } catch (error) {
    return internalError("PATCH /api/tasks/[id]", error);
  }
}

/** DELETE /api/tasks/[id] (tasks:delete): soft delete. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "delete", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await softDeleteTask({ companyId: auth.companyObjectId, access: taskAccessOf(auth), id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/tasks/[id]", error);
  }
}
