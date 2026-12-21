import { NextRequest, NextResponse } from "next/server";

import { deleteSupplierCatalogueItem, updateSupplierCatalogueItem } from "@/db/repository/supplier-catalogue";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { updateSupplierCatalogueItemSchema } from "@/validators/supplier-catalogue.schema";

type RouteParams = { params: Promise<{ id: string; itemId: string }> };

/** Client spec 21 Dec 2026 §5.1: PATCH / DELETE one article of the supplier's catalogue (suppliers:edit). */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "suppliers", action: "edit" });
    if (!auth.success) return auth.response;
    const { id, itemId } = await params;
    const parsed = updateSupplierCatalogueItemSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateSupplierCatalogueItem({ companyId: auth.companyObjectId, scope: auth.tenant, supplierId: id, itemId, actorId: auth.user.id, input: parsed.data, withPrices: await costVisible(auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/suppliers/[id]/catalogue/[itemId]", error);
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "suppliers", action: "edit" });
    if (!auth.success) return auth.response;
    const { id, itemId } = await params;
    const result = await deleteSupplierCatalogueItem({ companyId: auth.companyObjectId, scope: auth.tenant, supplierId: id, itemId, actorId: auth.user.id });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/suppliers/[id]/catalogue/[itemId]", error);
  }
}
