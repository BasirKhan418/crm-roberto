import { NextRequest, NextResponse } from "next/server";

import { updateDefinition } from "@/db/repository/custom-field";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson, repositoryFailure } from "@/lib/custom-fields/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { customFieldIdParamsSchema, updateCustomFieldSchema } from "@/validators/custom-field.schema";
import { createI18nKey } from "@/lib/i18n/messages";

type RouteParams = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "customFields", action: "manage", feature: "customFields" });
    if (!auth.success) return auth.response;

    const idParsed = customFieldIdParamsSchema.safeParse(await params);
    if (!idParsed.success) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.customFieldNotFound") }, { status: 404 });

    const parsed = updateCustomFieldSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const result = await updateDefinition({
      companyId: auth.companyObjectId,
      id: idParsed.data.id,
      userId: auth.user.id,
      payload: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("[PATCH /api/custom-fields/[id]]", error);
  }
}
