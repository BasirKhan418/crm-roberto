import { NextRequest, NextResponse } from "next/server";

import { archiveVehicle, getVehicle, listVehicleReminders, updateVehicle, vehicleHistory } from "@/db/repository/vehicle";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { customFieldsForUpdate, withCustomFields } from "@/lib/custom-fields/route-helpers";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { requireModulePermission } from "@/lib/role-matrix";
import { createI18nKey } from "@/lib/i18n/messages";
import { buildValidationError } from "@/utils/api/validation";
import { updateVehicleSchema } from "@/validators/vehicle.schema";

type RouteParams = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ success: false, message: createI18nKey("vehicles.errors.notFound") }, { status: 404 });

/**
 * GET /api/vehicles/[id] (clients:view): the vehicle, its maintenance reminders and its history — repair orders,
 * quotes and invoices, each only when the caller may view that module (empty list otherwise).
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const item = await getVehicle({ companyId: auth.companyObjectId, scope: auth.tenant, id });
    if (!item) return notFound();

    const can = async (moduleKey: "quotes" | "invoices" | "projects") =>
      (await requireModulePermission({ companyId: auth.companyId, role: auth.user.role, moduleKey, action: "view", featureFlags: auth.company.featureFlags })).success;
    const [quotes, invoices, projects] = await Promise.all([can("quotes"), can("invoices"), can("projects")]);
    const [history, reminders] = await Promise.all([
      vehicleHistory({ companyId: auth.companyObjectId, scope: auth.tenant, vehicleId: id }),
      listVehicleReminders({ companyId: auth.companyObjectId, vehicleId: id }),
    ]);
    return NextResponse.json({
      success: true,
      item,
      reminders,
      history: {
        projects: projects && auth.company.featureFlags.businessCenter ? history.projects : [],
        // Garage QA report 18 Dec 2026 (G1): reception and quality control & delivery reports (same right as the orders).
        receptions: projects && auth.company.featureFlags.businessCenter ? history.receptions : [],
        deliveries: projects && auth.company.featureFlags.businessCenter ? history.deliveries : [],
        quotes: quotes ? history.quotes : [],
        invoices: invoices ? history.invoices : [],
      },
    });
  } catch (error) {
    return internalError("GET /api/vehicles/[id]", error);
  }
}

/** PATCH /api/vehicles/[id] (clients:edit). */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "edit" });
    if (!auth.success) return auth.response;
    const parsed = updateVehicleSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const { id } = await params;
    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: "vehicle", scope: auth.tenant, id, input: parsed.data.customFields });
    if (!cf.ok) return cf.response;
    const result = await updateVehicle({ companyId: auth.companyObjectId, scope: auth.tenant, userId: auth.user.id, id, input: withCustomFields(parsed.data, cf.value) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/vehicles/[id]", error);
  }
}

/** DELETE /api/vehicles/[id] (clients:delete): archives the vehicle (documents keep their vehicle details). */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "delete" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await archiveVehicle({ companyId: auth.companyObjectId, userId: auth.user.id, id });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalError("DELETE /api/vehicles/[id]", error);
  }
}
