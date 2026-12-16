import { NextRequest, NextResponse } from "next/server";

import { loadDailyReportsForPdf } from "@/db/repository/daily-report";
import { DAILY_REPORT_PDF_REPORTS_MAX } from "@/lib/daily-reports/constants";
import { dailyReportPdfFileName } from "@/lib/daily-reports/helpers";
import { dailyReportGate, localeOf } from "@/lib/daily-reports/http";
import { renderDailyReportPdf } from "@/lib/pdf/render-daily-report";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/projects/[id]/daily-reports/pdf?from=YYYY-MM-DD&to=YYYY-MM-DD (progress:view, project access): the reports
 * of the range (≤ 92 days, at most 62 reports, oldest first, one per page) as one PDF. No report → 404.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await dailyReportGate(request, id, "view");
    if (!gate.ok) return gate.response;
    const from = request.nextUrl.searchParams.get("from") ?? "";
    const to = request.nextUrl.searchParams.get("to") ?? "";
    const source = await loadDailyReportsForPdf({
      companyId: gate.auth.companyObjectId,
      projectId: gate.project._id,
      from,
      to,
      actor: gate.actor,
      limit: DAILY_REPORT_PDF_REPORTS_MAX,
    });
    if (!source.success) return failureResponse(source);
    const pdf = await renderDailyReportPdf({
      locale: localeOf(gate.auth),
      companyId: gate.auth.companyObjectId,
      source: source.data,
      period: { from, to },
    });
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${dailyReportPdfFileName(source.data.project.number, from, to)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return internalError("GET /api/projects/[id]/daily-reports/pdf", error);
  }
}
