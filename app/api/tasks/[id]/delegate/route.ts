import { NextRequest, NextResponse } from "next/server";

import { delegateTask } from "@/db/repository/task";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { taskAccessOf } from "@/lib/tasks/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { delegateTaskSchema } from "@/validators/task.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/tasks/[id]/delegate { toUserId, note? } (tasks:edit; only the assignee or tasks:manage). */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tasks", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = delegateTaskSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await delegateTask({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: taskAccessOf(auth),
      id,
      toUserId: parsed.data.toUserId,
      note: parsed.data.note ?? null,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("task", result.data, false) });
  } catch (error) {
    return internalError("POST /api/tasks/[id]/delegate", error);
  }
}
