import { NextResponse } from "next/server";

import { getHrDashboard } from "@/db/repository/hr-dashboard";
import { authorizeHr } from "@/lib/hr/http";
import { internalError } from "@/lib/projects/http";

/** GET /api/hr/dashboard (hr:view): headcount, dates to follow, who is away. Health and accidents need hrConfidential:view. */
export async function GET() {
  try {
    const auth = await authorizeHr("view");
    if (!auth.success) return auth.response;
    return NextResponse.json({ success: true, item: await getHrDashboard({ companyId: auth.companyObjectId, confidential: auth.confidential.view, time: auth.time.view ? { scope: auth.time.scope } : undefined }) });
  } catch (error) {
    return internalError("GET /api/hr/dashboard", error);
  }
}
