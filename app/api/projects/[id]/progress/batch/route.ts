import { NextRequest, NextResponse } from "next/server";

import { recordProgressBatch } from "@/db/repository/progress";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { constructionFailure, constructionProjectGate } from "@/lib/construction/progress-amendment-http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { batchProgressSchema } from "@/validators/progress.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/projects/[id]/progress/batch { entries: [{ workItemId, mode, value }] (≤ 300, one per item), recordedAt?,
 * note? } (progress:create, project access): the mobile "end of day" form. All-or-nothing: one invalid entry →
 * nothing saved (400 / 409 on `entries.<i>.…`). 201 { entries, workItems }.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "progress", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await constructionProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = batchProgressSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await recordProgressBatch({
      companyId: auth.companyObjectId,
      project: gate.project,
      actor: { userId: auth.user.id, name: String(auth.user.name ?? ""), canManage: auth.permissions.canManage },
      input: parsed.data,
      featureFlags: auth.company.featureFlags,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, ...result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/progress/batch", error);
  }
}
