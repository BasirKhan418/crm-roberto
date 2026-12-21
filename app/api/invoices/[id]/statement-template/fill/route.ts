import { NextRequest, NextResponse } from "next/server";

import { fillStatementTemplate } from "@/db/repository/statement-template";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { localeOfUser } from "@/lib/construction/billing-http";
import { documentAccessOf } from "@/lib/documents/http";
import { failureResponse, internalError } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/invoices/[id]/statement-template/fill (client spec 21 Dec 2026 §4.2; invoices:manage AND documents:create,
 * feature construction): writes the zones on a COPY of the general contractor's template and files it with the
 * project's documents (the template itself never changes). No template / no zone → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const invoices = await authorizeCompanyRoute({ moduleKey: "invoices", action: "manage", feature: "construction" });
    if (!invoices.success) return invoices.response;
    const auth = await authorizeCompanyRoute({ moduleKey: "documents", action: "create", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const result = await fillStatementTemplate({
      companyId: auth.companyObjectId,
      tenant: auth.tenant,
      access: await documentAccessOf(auth),
      invoiceId: id,
      actorId: auth.user.id,
      locale: localeOfUser(auth.user.locale),
      ipAddress: getClientIp(request),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/invoices/[id]/statement-template/fill", error);
  }
}
