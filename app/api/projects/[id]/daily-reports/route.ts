import { NextRequest, NextResponse } from "next/server";

import { listDailyReports } from "@/db/repository/daily-report";
import { monthBounds } from "@/lib/daily-reports/helpers";
import { dailyReportGate } from "@/lib/daily-reports/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { dailyReportListQuerySchema } from "@/validators/daily-report.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/daily-reports?month=YYYY-MM | ?from=YYYY-MM-DD&to=YYYY-MM-DD (progress:view, project access):
 * the site journal of the period (≤ 92 days), newest day first. 200 { items }.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await dailyReportGate(request, id, "view");
    if (!gate.ok) return gate.response;
    const parsed = dailyReportListQuerySchema.safeParse(
      Object.fromEntries(request.nextUrl.searchParams),
    );
    if (!parsed.success)
      return NextResponse.json(buildValidationError(parsed.error), {
        status: 400,
      });
    const range = parsed.data.month
      ? monthBounds(parsed.data.month)
      : { from: parsed.data.from as string, to: parsed.data.to as string };
    if (!range)
      return NextResponse.json(
        {
          success: false,
          message: createI18nKey("dailyReports.validation.invalidMonth"),
        },
        { status: 400 },
      );
    const result = await listDailyReports({
      companyId: gate.auth.companyObjectId,
      projectId: gate.project._id,
      from: range.from,
      to: range.to,
      actor: gate.actor,
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({
      success: true,
      items: result.data,
      from: range.from,
      to: range.to,
    });
  } catch (error) {
    return internalError("GET /api/projects/[id]/daily-reports", error);
  }
}
