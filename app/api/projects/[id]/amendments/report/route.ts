import { NextRequest, NextResponse } from "next/server";

import { reportAmendment } from "@/db/repository/amendment";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { amendmentActorOf, constructionFailure, constructionProjectGate } from "@/lib/construction/progress-amendment-http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { reportAmendmentSchema } from "@/validators/amendment.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/projects/[id]/amendments/report { title, description?, mediaIds?, suggestedLines?[{ description, unit?,
 * quantity? }] } (amendments:create, project access: technicians only on their projects): a field report of extra
 * work. Status forced to "reported", no prices (any price / status / number in the body is ignored), photos must be
 * this project's media. Notifies the amendment managers. 201 { item }.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await constructionProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = reportAmendmentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await reportAmendment({
      companyId: auth.companyObjectId,
      project: gate.project,
      actor: await amendmentActorOf(auth),
      input: parsed.data,
      featureFlags: auth.company.featureFlags,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return constructionFailure(result);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/projects/[id]/amendments/report", error);
  }
}
