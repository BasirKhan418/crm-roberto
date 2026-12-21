import { NextRequest, NextResponse } from "next/server";

import { applyDailyReportProgress, validateDailyReport } from "@/db/repository/daily-report";
import { dailyReportGate, invalidDayResponse, localeOf } from "@/lib/daily-reports/http";
import { translate } from "@/lib/i18n/messages";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; date: string }> };

/**
 * POST /api/projects/[id]/daily-reports/[date]/validate (progress:create): draft → validated (locked). 404 / 409.
 * The report's progress lines are applied to the project's progress first (client spec 21 Dec 2026 §3.2).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, date } = await params;
    const gate = await dailyReportGate(request, id, "create", { write: true });
    if (!gate.ok) return gate.response;
    // Access first (401 / 403 / 404), then the day (400).
    const invalid = invalidDayResponse(date);
    if (invalid) return invalid;
    // Client spec 21 Dec 2026 §3.2: the report's « Travaux réalisés » go into the progress first (all-or-nothing).
    const [year, month, dayOfMonth] = date.split("-");
    const progress = await applyDailyReportProgress({
      companyId: gate.auth.companyObjectId,
      project: gate.project,
      day: date,
      actor: { ...gate.actor, name: String(gate.auth.user.name ?? "") },
      note: translate(localeOf(gate.auth), "dailyReports.form.progressNote", { date: `${dayOfMonth}/${month}/${year}` }),
      featureFlags: gate.auth.company.featureFlags,
    });
    if (!progress.success) return failureResponse(progress);
    const result = await validateDailyReport({
      companyId: gate.auth.companyObjectId,
      projectId: gate.project._id,
      day: date,
      actor: gate.actor,
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError(
      "POST /api/projects/[id]/daily-reports/[date]/validate",
      error,
    );
  }
}
