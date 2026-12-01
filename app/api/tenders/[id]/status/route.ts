import { NextRequest, NextResponse } from "next/server";

import { getTenderStatus } from "@/db/repository/tender";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";
import { tenderNotFound } from "@/lib/tenders/http";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/tenders/[id]/status (tenders:view): lightweight {status, progress, error, stats} for polling. */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const status = await getTenderStatus({ companyId: auth.companyObjectId, id });
    if (!status) return tenderNotFound();
    return NextResponse.json({ success: true, item: status });
  } catch (error) {
    return internalError("GET /api/tenders/[id]/status", error);
  }
}
