import { NextRequest, NextResponse } from "next/server";

import { createProject, listProjects, withProjectProgress } from "@/db/repository/project";
import { withProjectContracts } from "@/db/repository/project-contract";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { customFieldListConditions, customFieldsForCreate } from "@/lib/custom-fields/route-helpers";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { failureResponse, internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { documentVehicle, vehicleSet, withoutVehicleKeys } from "@/lib/vehicles/document-link";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { createProjectSchema, projectListQueryInput, projectListQuerySchema } from "@/validators/project.schema";

/** GET /api/projects (projects:view, feature businessCenter): visible projects, money stripped without projectFinancials. */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;

    const params = request.nextUrl.searchParams;
    const parsed = projectListQuerySchema.safeParse(projectListQueryInput(params));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const cf = await customFieldListConditions({ companyId: auth.companyId, entity: "project", searchParams: params });
    if (!cf.ok) return cf.response;

    const canView = await canViewProjectFinancials(auth);
    const result = await listProjects({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: projectAccessOf(auth),
      query: parsed.data,
      customFilters: cf.conditions,
      canViewFinancials: canView,
    });
    const progressed = await withProjectProgress(auth.companyObjectId, result.items, canView);
    const items = canView ? await withProjectContracts(auth.companyObjectId, progressed) : progressed;
    return NextResponse.json({ success: true, items: stripFinancials("project", items, canView), pagination: result.pagination });
  } catch (error) {
    return internalError("GET /api/projects", error);
  }
}

/** POST /api/projects (projects:create). */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;

    const parsed = createProjectSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const cf = await customFieldsForCreate({ companyId: auth.companyId, entity: "project", input: parsed.data.customFields });
    if (!cf.ok) return cf.response;

    // Garage sector: the vehicle must be the client's (checked before the repair order is written).
    const vehicle = await documentVehicle({ companyId: auth.companyObjectId, clientId: parsed.data.clientId, input: parsed.data, source: { kind: "project" } });
    if (!vehicle.ok) return vehicle.response;

    const canView = await canViewProjectFinancials(auth);
    // Without projectFinancials the contract and cost amounts cannot be set either.
    const data = withoutVehicleKeys(parsed.data);
    const input = canView ? data : { ...data, budget: { ...data.budget, amountExclTax: null, estimatedCostExclTax: null } };
    const result = await createProject({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      userId: auth.user.id,
      input,
      customFields: cf.value,
      ipAddress: getClientIp(request),
      extras: { vehicle: vehicleSet(vehicle.value) },
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("project", result.data, canView) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects", error);
  }
}
