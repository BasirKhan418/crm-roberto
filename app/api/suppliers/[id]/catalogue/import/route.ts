import { NextRequest, NextResponse } from "next/server";

import { importSupplierCatalogue } from "@/db/repository/supplier-catalogue";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible } from "@/lib/materials/api";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { supplierCatalogueImportSchema } from "@/validators/supplier-catalogue.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * Client spec 21 Dec 2026 §5.1: POST /api/suppliers/[id]/catalogue/import {rows[{row, body}], dryRun?} (suppliers:edit).
 * The browser read the Excel/CSV price list; dryRun = preview (created / updated / skipped), then the real import.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "suppliers", action: "edit" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = supplierCatalogueImportSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await importSupplierCatalogue({ companyId: auth.companyObjectId, scope: auth.tenant, supplierId: id, actorId: auth.user.id, input: parsed.data, withPrices: await costVisible(auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, report: result.data }, { status: result.data.dryRun ? 200 : 201 });
  } catch (error) {
    return internalError("POST /api/suppliers/[id]/catalogue/import", error);
  }
}
