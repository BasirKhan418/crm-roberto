import { NextRequest, NextResponse } from "next/server";

import { authorizeSelfRoute } from "@/lib/company-route-access";
import { buildMyWork } from "@/lib/me/work";
import { planningToday } from "@/lib/planning/http";
import { internalError } from "@/lib/projects/http";

/** GET /api/me/work/today (company-self): GET /api/me/work for today only (the /field home; budget 150 ms p95). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const today = planningToday(request.nextUrl.searchParams.get("asOf"));
    const work = await buildMyWork({ companyId: auth.companyObjectId, userId: auth.user.id, from: today, to: today, today, construction: auth.company.featureFlags.construction === true });
    return NextResponse.json({ success: true, ...work });
  } catch (error) {
    return internalError("GET /api/me/work/today", error);
  }
}
