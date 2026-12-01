import { NextRequest, NextResponse } from "next/server";

import { deleteTaskComment, editTaskComment } from "@/db/repository/task";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { taskAccessOf } from "@/lib/tasks/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { taskCommentSchema } from "@/validators/task.schema";

type RouteParams = { params: Promise<{ id: string; commentId: string }> };

/** PATCH /api/tasks/[id]/comments/[commentId] { body } (tasks:edit): author only, within 15 minutes. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id, commentId } = await params;
    const parsed = taskCommentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await editTaskComment({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: taskAccessOf(auth),
      id,
      commentId,
      body: parsed.data.body,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("task", result.data, false) });
  } catch (error) {
    return internalError("PATCH /api/tasks/[id]/comments/[commentId]", error);
  }
}

/**
 * DELETE /api/tasks/[id]/comments/[commentId] (tasks:edit; the author, or tasks:manage): the body becomes "[deleted]".
 * tasks:edit (not delete) so technicians can remove their own comments (M03-D15).
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id, commentId } = await params;
    const result = await deleteTaskComment({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: taskAccessOf(auth),
      id,
      commentId,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("task", result.data, false) });
  } catch (error) {
    return internalError("DELETE /api/tasks/[id]/comments/[commentId]", error);
  }
}
