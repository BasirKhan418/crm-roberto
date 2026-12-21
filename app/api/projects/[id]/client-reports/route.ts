import { NextRequest, NextResponse } from "next/server";

import { generateClientReport, listClientReports } from "@/db/repository/client-progress-report";
import { clientReportGate, reportLocale } from "@/lib/client-reports/http";
import { failureResponse, internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/projects/[id]/client-reports (progress:view): the reports (newest first, with their send) + the frequency. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await clientReportGate(request, id, "view");
    if (!gate.ok) return gate.response;
    const data = await listClientReports({ companyId: gate.auth.companyObjectId, projectId: gate.project._id });
    return NextResponse.json({ success: true, ...data });
  } catch (error) {
    return internalError("GET /api/projects/[id]/client-reports", error);
  }
}

/**
 * POST /api/projects/[id]/client-reports (progress:create): « Générer un compte rendu maintenant » — the open draft
 * (200) or a new draft built from the site data (201).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await clientReportGate(request, id, "create", { write: true });
    if (!gate.ok) return gate.response;
    const result = await generateClientReport({ companyId: gate.auth.companyObjectId, project: gate.project, actor: gate.actor, locale: reportLocale(gate.auth) });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data.report, created: result.data.created }, { status: result.data.created ? 201 : 200 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/client-reports", error);
  }
}
