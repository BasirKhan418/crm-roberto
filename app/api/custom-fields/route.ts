import { NextRequest, NextResponse } from "next/server";

import { createDefinition, listDefinitions } from "@/db/repository/custom-field";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { CUSTOM_FIELD_ENTITY_MODULE } from "@/lib/custom-fields/constants";
import { internalError, readJson, repositoryFailure } from "@/lib/custom-fields/http";
import { authorizeCompanyRouteAny, type RouteAccessOption } from "@/lib/route-access-fallback";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createCustomFieldSchema, listCustomFieldsQuerySchema } from "@/validators/custom-field.schema";

/**
 * GET /api/custom-fields?entity=&includeArchived=
 * customFields:view, or (with an entity) view on that entity's module: forms need the definitions.
 */
export async function GET(request: NextRequest) {
  try {
    const parsed = listCustomFieldsQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    const options: RouteAccessOption[] = [{ moduleKey: "customFields", action: "view", feature: "customFields" }];
    if (parsed.success && parsed.data.entity) {
      options.push({ moduleKey: CUSTOM_FIELD_ENTITY_MODULE[parsed.data.entity], action: "view", feature: "customFields" });
    }
    const auth = await authorizeCompanyRouteAny(options);
    if (!auth.success) return auth.response;
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const items = await listDefinitions({
      companyId: auth.companyObjectId,
      entity: parsed.data.entity,
      includeArchived: parsed.data.includeArchived,
    });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    return internalError("[GET /api/custom-fields]", error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "customFields", action: "manage", feature: "customFields" });
    if (!auth.success) return auth.response;

    const parsed = createCustomFieldSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const result = await createDefinition({
      companyId: auth.companyObjectId,
      userId: auth.user.id,
      payload: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return repositoryFailure(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("[POST /api/custom-fields]", error);
  }
}
