import { NextRequest, NextResponse } from "next/server";

import { createSupplierCatalogueItem, listSupplierCatalogue } from "@/db/repository/supplier-catalogue";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { supplierCatalogueItemSchema, supplierCatalogueListQuerySchema } from "@/validators/supplier-catalogue.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * Client spec 21 Dec 2026 §5.1: the supplier's catalogue.
 * GET /api/suppliers/[id]/catalogue?search|page|limit (suppliers:view) — prices only with the material cost right.
 * POST (suppliers:edit) — one article (reference, name, unit, pack, list price, category, negotiated price).
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "suppliers", action: "view" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = supplierCatalogueListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const withPrices = await costVisible(auth);
    const result = await listSupplierCatalogue({ companyId: auth.companyObjectId, scope: auth.tenant, supplierId: id, ...parsed.data, withPrices });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, ...result.data, withPrices });
  } catch (error) {
    return internalError("GET /api/suppliers/[id]/catalogue", error);
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "suppliers", action: "edit" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = supplierCatalogueItemSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await createSupplierCatalogueItem({ companyId: auth.companyObjectId, scope: auth.tenant, supplierId: id, actorId: auth.user.id, input: parsed.data, withPrices: await costVisible(auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/suppliers/[id]/catalogue", error);
  }
}
