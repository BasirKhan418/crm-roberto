import { NextRequest, NextResponse } from "next/server";

import { updateClientReportSettings } from "@/db/repository/client-progress-report";
import { clientReportGate } from "@/lib/client-reports/http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { clientReportSettingsSchema } from "@/validators/client-report.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * PUT /api/projects/[id]/client-reports/settings { frequency, everyDays? } (projects:edit): how often the team is
 * reminded to report to the client (never / weekly / every 15 days / monthly / every X days). Never sends anything.
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const gate = await clientReportGate(request, id, "settings", { write: true });
    if (!gate.ok) return gate.response;
    const parsed = clientReportSettingsSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await updateClientReportSettings({ companyId: gate.auth.companyObjectId, projectId: gate.project._id, input: parsed.data, actor: gate.actor });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, settings: result.data });
  } catch (error) {
    return internalError("PUT /api/projects/[id]/client-reports/settings", error);
  }
}
