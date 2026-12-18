import { NextRequest, NextResponse } from "next/server";

import { loadDailyReportsForPdf } from "@/db/repository/daily-report";
import { dailyReportPdfFileName } from "@/lib/daily-reports/helpers";
import {
  dailyReportGate,
  invalidDayResponse,
  localeOf,
} from "@/lib/daily-reports/http";
import { renderDailyReportPdf } from "@/lib/pdf/render-daily-report";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string; date: string }> };

/** GET /api/projects/[id]/daily-reports/[date]/pdf (progress:view, project access): the day's report as a PDF (inline). */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, date } = await params;
    const gate = await dailyReportGate(request, id, "view");
    if (!gate.ok) return gate.response;
    // Access first (401 / 403 / 404), then the day (400).
    const invalid = invalidDayResponse(date);
    if (invalid) return invalid;
    const source = await loadDailyReportsForPdf({
      companyId: gate.auth.companyObjectId,
      projectId: gate.project._id,
      from: date,
      to: date,
      actor: gate.actor,
      limit: 1,
    });
    if (!source.success) return failureResponse(source);
    const pdf = await renderDailyReportPdf({
      locale: localeOf(gate.auth),
      companyId: gate.auth.companyObjectId,
      source: source.data,
      period: null,
    });
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${dailyReportPdfFileName(source.data.project.number, date)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return internalError(
      "GET /api/projects/[id]/daily-reports/[date]/pdf",
      error,
    );
  }
}
