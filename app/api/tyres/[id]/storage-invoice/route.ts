import { NextResponse } from "next/server";

import { invoiceTyreStorage } from "@/db/repository/tyre-storage-invoice";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { tyreGate } from "@/lib/garage/tyres-http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import type { NextRequest } from "next/server";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * Garage report 18 Dec 2026 (FG3). POST /api/tyres/[id]/storage-invoice (clients:edit + invoices:create): creates a
 * draft invoice for the set's current storage period (customer, vehicle, one storage line at the set's fee). 409 when
 * the period is already invoiced, the fee is missing or the set has no storage period.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const gate = await tyreGate("edit");
    if (!gate.ok) return gate.response;
    const invoices = await authorizeCompanyRoute({ moduleKey: "invoices", action: "create" });
    if (!invoices.success) return invoices.response;
    const { id } = await params;
    const result = await invoiceTyreStorage({
      companyId: gate.auth.companyObjectId,
      userId: gate.auth.user.id,
      id,
      locale: gate.auth.user.locale === "en" ? "en" : "fr",
      ip: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, data: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/tyres/[id]/storage-invoice", error);
  }
}
