import { NextRequest, NextResponse } from "next/server";

import { listDueVehicleReminders } from "@/db/repository/vehicle";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";

/** GET /api/vehicles/reminders?days=30 (clients:view): open maintenance reminders due within `days` (overdue included). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "clients", action: "view" });
    if (!auth.success) return auth.response;
    const days = Math.min(365, Math.max(0, Number(request.nextUrl.searchParams.get("days") ?? 30) || 30));
    const until = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    return NextResponse.json({ success: true, items: await listDueVehicleReminders({ companyId: auth.companyObjectId, until }) });
  } catch (error) {
    return internalError("GET /api/vehicles/reminders", error);
  }
}
