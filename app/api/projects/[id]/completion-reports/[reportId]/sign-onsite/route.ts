import { NextRequest, NextResponse } from "next/server";

import { signCompletionOnsite } from "@/db/repository/completion-report";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canSignOnsite, COMPLETION_MODULE, completionActorOf, completionGate, forbidden } from "@/lib/construction/completion-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { signOnsiteSchema } from "@/validators/completion-report.schema";

export const maxDuration = 60;

type RouteParams = { params: Promise<{ id: string; reportId: string }> };

/**
 * POST /api/projects/[id]/completion-reports/[reportId]/sign-onsite
 * { signerName, signerEmail?, signatureDataUrl, customerComments?, reservations?, geo? } (completion:edit + project
 * supervisor / field team or a manager, lib/construction/completion-http.ts): draft | sent → signed. Renders and
 * stores the signed PDF once (sha256), archives it in the project and client documents (immutable), emails the copy,
 * notifies, audits. 400 invalid signature; 409 signed / concurrent signature; 403 not allowed to sign.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reportId } = await params;
    const gate = await completionGate(auth, id, { write: "reservation" });
    if (!gate.ok) return gate.response;
    if (!(await canSignOnsite(auth, gate.project, gate.restricted))) return forbidden("completion.signNotAllowed");
    const parsed = signOnsiteSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const result = await signCompletionOnsite({ companyId: auth.companyObjectId, project: gate.project, reportId, actor: await completionActorOf(auth, request), input: parsed.data });
    if (!result.success) return failureResponse(result);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/projects/[id]/completion-reports/[reportId]/sign-onsite", error);
  }
}
