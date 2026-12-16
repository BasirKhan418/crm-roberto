import { NextRequest, NextResponse } from "next/server";

import { getProject, softDeleteProject, updateProject, withProjectProgress } from "@/db/repository/project";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { customFieldsForUpdate } from "@/lib/custom-fields/route-helpers";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { stripFinancials } from "@/lib/financials/strip";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, projectAccessOf, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { updateProjectSchema, type CreateProjectInput } from "@/validators/project.schema";
import mongoose from "mongoose";
import Amendment from "@/db/models/Amendment";
import Project from "@/db/models/Project";
import { documentVehicle, vehicleSet, withoutVehicleKeys } from "@/lib/vehicles/document-link";

type RouteParams = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ success: false, message: createI18nKey("projects.notFound") }, { status: 404 });

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const project = await getProject({ companyId: auth.companyObjectId, scope: auth.tenant, access: projectAccessOf(auth), id });
    if (!project) return notFound();
    const canView = await canViewProjectFinancials(auth);
    const [progressed] = await withProjectProgress(auth.companyObjectId, [project], canView);
    // Client report I3: the overview shows « Budget initial + avenants »; accepted amendments are in cents.
    let item = progressed;
    if (canView && typeof progressed.budget?.amountExclTax === "number") {
      const [row] = await Amendment.aggregate<{ cents: number }>([
        { $match: { companyId: auth.companyObjectId, projectId: new mongoose.Types.ObjectId(String(progressed._id)), status: "accepted", deletedAt: null } },
        { $group: { _id: null, cents: { $sum: { $ifNull: ["$totals.netExclTax", 0] } } } },
      ]);
      const amendmentsExclTax = Math.round(Number(row?.cents) || 0) / 100;
      if (amendmentsExclTax !== 0) item = { ...progressed, budget: { ...progressed.budget, amendmentsExclTax } };
    }
    return NextResponse.json({ success: true, item: stripFinancials("project", item, canView) });
  } catch (error) {
    return internalError("GET /api/projects/[id]", error);
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "edit", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = updateProjectSchema.safeParse(await readJson(request) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const data = parsed.data as Partial<CreateProjectInput>;

    const cf = await customFieldsForUpdate({ companyId: auth.companyId, entity: "project", scope: auth.tenant, id, input: data.customFields });
    if (!cf.ok) return cf.response;

    // Garage sector: the repair order's vehicle (checked against the final client before anything is written).
    const vehicleInput = parsed.data as { vehicleId?: string | null; vehicleMileageKm?: number | null; clientId?: string };
    let vehicleFields: Record<string, unknown> = {};
    const current = /^[a-f0-9]{24}$/i.test(id)
      ? await Project.findOne({ _id: new mongoose.Types.ObjectId(id), companyId: auth.companyObjectId, deletedAt: null })
          .select("clientId vehicleId vehicleSnapshot.mileageKm")
          .lean<{ clientId: mongoose.Types.ObjectId; vehicleId?: mongoose.Types.ObjectId | null; vehicleSnapshot?: { mileageKm?: number | null } | null } | null>()
      : null;
    if (current) {
      const vehicle = await documentVehicle({
        companyId: auth.companyObjectId,
        clientId: vehicleInput.clientId ?? String(current.clientId),
        input: vehicleInput,
        current: { vehicleId: current.vehicleId ?? null, clientId: current.clientId, mileageKm: current.vehicleSnapshot?.mileageKm ?? null },
        source: { kind: "project", id },
      });
      if (!vehicle.ok) return vehicle.response;
      vehicleFields = vehicleSet(vehicle.value);
    }

    const canView = await canViewProjectFinancials(auth);
    const input = { ...withoutVehicleKeys(data as Partial<CreateProjectInput> & { vehicleId?: string | null; vehicleMileageKm?: number | null }) } as Partial<CreateProjectInput>;
    delete input.customFields;
    // The budget amount is only writable with projectFinancials (hours stay editable).
    if (!canView && input.budget) input.budget = { hours: input.budget.hours };

    const result = await updateProject({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      access: projectAccessOf(auth),
      id,
      input,
      customFields: cf.value,
      ipAddress: getClientIp(request),
      vehicle: vehicleFields,
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: stripFinancials("project", result.data, canView) });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]", error);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "projects", action: "delete", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await softDeleteProject({ companyId: auth.companyObjectId, access: projectAccessOf(auth), id, ipAddress: getClientIp(request) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]", error);
  }
}
