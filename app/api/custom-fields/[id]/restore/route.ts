import { NextRequest, NextResponse } from "next/server";

import { restoreDefinition } from "@/db/repository/custom-field";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, repositoryFailure } from "@/lib/custom-fields/http";
import { getClientIp } from "@/utils/api/request";
import { customFieldIdParamsSchema } from "@/validators/custom-field.schema";
import { createI18nKey } from "@/lib/i18n/messages";

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "customFields", action: "manage", feature: "customFields" });
    if (!auth.success) return auth.response;

    const idParsed = customFieldIdParamsSchema.safeParse(await params);
    if (!idParsed.success) return NextResponse.json({ success: false, message: createI18nKey("serverMessages.customFieldNotFound") }, { status: 404 });

    const result = await restoreDefinition({
      companyId: auth.companyObjectId,
      id: idParsed.data.id,
      userId: auth.user.id,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("[POST /api/custom-fields/[id]/restore]", error);
  }
}
