import { NextRequest, NextResponse } from "next/server";

import {
  deleteDailyReport,
  getDailyReport,
  upsertDailyReport,
} from "@/db/repository/daily-report";
import { dailyReportGate, invalidDayResponse } from "@/lib/daily-reports/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { upsertDailyReportSchema } from "@/validators/daily-report.schema";

type RouteParams = { params: Promise<{ id: string; date: string }> };

/** GET /api/projects/[id]/daily-reports/[date] (progress:view, project access): the day's report with its photos, or 404. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, date } = await params;
    const gate = await dailyReportGate(request, id, "view");
    if (!gate.ok) return gate.response;
    // Access first (401 / 403 / 404), then the day (400).
    const invalid = invalidDayResponse(date);
    if (invalid) return invalid;
    const item = await getDailyReport({
      companyId: gate.auth.companyObjectId,
      projectId: gate.project._id,
      day: date,
      actor: gate.actor,
    });
    if (!item)
      return NextResponse.json(
        { success: false, message: createI18nKey("dailyReports.notFound") },
        { status: 404 },
      );
    return NextResponse.json({ success: true, item });
  } catch (error) {
    return internalError("GET /api/projects/[id]/daily-reports/[date]", error);
  }
}

/**
 * PUT /api/projects/[id]/daily-reports/[date] (progress:create, project access): creates the day's draft (201) or
 * updates it (200). Validated → 409 dailyReports.locked; future day → 400; foreign staff / work items / media → 400.
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, date } = await params;
    const gate = await dailyReportGate(request, id, "create", { write: true });
    if (!gate.ok) return gate.response;
    // Access first (401 / 403 / 404), then the day (400).
    const invalid = invalidDayResponse(date);
    if (invalid) return invalid;
    const parsed = upsertDailyReportSchema.safeParse(
      (await readJson(request)) ?? {},
    );
    if (!parsed.success)
      return NextResponse.json(buildValidationError(parsed.error), {
        status: 400,
      });
    const result = await upsertDailyReport({
      companyId: gate.auth.companyObjectId,
      projectId: gate.project._id,
      day: date,
      input: parsed.data,
      actor: gate.actor,
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json(
      { success: true, item: result.data.report, created: result.data.created },
      { status: result.data.created ? 201 : 200 },
    );
  } catch (error) {
    return internalError("PUT /api/projects/[id]/daily-reports/[date]", error);
  }
}

/** DELETE /api/projects/[id]/daily-reports/[date] (progress:create): drafts only (409), author or manager (403). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, date } = await params;
    const gate = await dailyReportGate(request, id, "create", { write: true });
    if (!gate.ok) return gate.response;
    // Access first (401 / 403 / 404), then the day (400).
    const invalid = invalidDayResponse(date);
    if (invalid) return invalid;
    const result = await deleteDailyReport({
      companyId: gate.auth.companyObjectId,
      projectId: gate.project._id,
      day: date,
      actor: gate.actor,
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError(
      "DELETE /api/projects/[id]/daily-reports/[date]",
      error,
    );
  }
}
