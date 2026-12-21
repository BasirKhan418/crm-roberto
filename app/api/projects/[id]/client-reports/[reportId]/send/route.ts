import { NextRequest, NextResponse } from "next/server";

import { clientReportGate, reportLocale } from "@/lib/client-reports/http";
import { sendClientReport } from "@/lib/client-reports/send";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { sendClientReportSchema } from "@/validators/client-report.schema";

type RouteParams = { params: Promise<{ id: string; reportId: string }> };

/**
 * POST /api/projects/[id]/client-reports/[reportId]/send { to, cc[], subject, message } (progress:create): sends the
 * draft with its PDF to À + Cc (send history per recipient), then freezes it. Sent → 409.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, reportId } = await params;
    const gate = await clientReportGate(request, id, "create", { write: true });
    if (!gate.ok) return gate.response;
    const parsed = sendClientReportSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await sendClientReport({
      companyId: gate.auth.companyObjectId,
      projectId: gate.project._id,
      reportId,
      input: parsed.data,
      actorId: gate.actor.userId,
      ipAddress: gate.actor.ipAddress,
      locale: reportLocale(gate.auth),
    });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/projects/[id]/client-reports/[reportId]/send", error);
  }
}
