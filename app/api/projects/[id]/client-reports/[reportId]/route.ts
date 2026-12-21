import { NextRequest, NextResponse } from "next/server";

import { clientReportView, deleteClientReport, getClientReport, updateClientReport } from "@/db/repository/client-progress-report";
import { clientReportGate } from "@/lib/client-reports/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { updateClientReportSchema } from "@/validators/client-report.schema";

type RouteParams = { params: Promise<{ id: string; reportId: string }> };

/** GET /api/projects/[id]/client-reports/[reportId] (progress:view). */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, reportId } = await params;
    const gate = await clientReportGate(request, id, "view");
    if (!gate.ok) return gate.response;
    const row = await getClientReport({ companyId: gate.auth.companyObjectId, projectId: gate.project._id, reportId });
    if (!row) return NextResponse.json({ success: false, message: createI18nKey("clientReports.notFound") }, { status: 404 });
    return NextResponse.json({ success: true, item: clientReportView(row) });
  } catch (error) {
    return internalError("GET /api/projects/[id]/client-reports/[reportId]", error);
  }
}

/** PATCH (progress:create): edits of a draft (message, photos, sections, extra works, weather, reservations, estimate). Sent → 409. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, reportId } = await params;
    const gate = await clientReportGate(request, id, "create", { write: true });
    if (!gate.ok) return gate.response;
    const parsed = updateClientReportSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateClientReport({ companyId: gate.auth.companyObjectId, projectId: gate.project._id, reportId, input: parsed.data, actor: gate.actor });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("PATCH /api/projects/[id]/client-reports/[reportId]", error);
  }
}

/** DELETE (progress:create): a draft only (409 once sent). */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, reportId } = await params;
    const gate = await clientReportGate(request, id, "create", { write: true });
    if (!gate.ok) return gate.response;
    const result = await deleteClientReport({ companyId: gate.auth.companyObjectId, projectId: gate.project._id, reportId, actor: gate.actor });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("DELETE /api/projects/[id]/client-reports/[reportId]", error);
  }
}
