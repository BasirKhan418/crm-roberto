import { NextRequest, NextResponse } from "next/server";

import { unlockDailyReport } from "@/db/repository/daily-report";
import { dailyReportGate, invalidDayResponse } from "@/lib/daily-reports/http";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; date: string }> };

/** POST /api/projects/[id]/daily-reports/[date]/unlock (progress:manage → else 403): validated → draft. 404 / 409. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, date } = await params;
    const gate = await dailyReportGate(request, id, "create", { write: true });
    if (!gate.ok) return gate.response;
    // Access first (401 / 403 / 404), then the day (400).
    const invalid = invalidDayResponse(date);
    if (invalid) return invalid;
    const result = await unlockDailyReport({
      companyId: gate.auth.companyObjectId,
      projectId: gate.project._id,
      day: date,
      actor: gate.actor,
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError(
      "POST /api/projects/[id]/daily-reports/[date]/unlock",
      error,
    );
  }
}
