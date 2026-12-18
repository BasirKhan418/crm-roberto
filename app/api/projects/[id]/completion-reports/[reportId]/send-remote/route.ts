import { NextRequest, NextResponse } from "next/server";

import { sendCompletionRemote } from "@/db/repository/completion-report";
import { recordTrialEmails, trialEmailPrecheck } from "@/db/repository/trial";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { COMPLETION_MODULE, completionActorOf, completionGate } from "@/lib/construction/completion-http";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { buildValidationError } from "@/utils/api/validation";
import { sendRemoteSchema } from "@/validators/completion-report.schema";

export const maxDuration = 60;

type RouteParams = { params: Promise<{ id: string; reportId: string }> };

/**
 * POST /api/projects/[id]/completion-reports/[reportId]/send-remote { recipients?[], message? } (completion:manage,
 * project access): draft → sent (content frozen) or a resend of a sent report (new token, the old link stops working).
 * Token 32 bytes, only its SHA-256 stored, expiry CompanySettings.billing.completionLinkValidityDays. The link is
 * emailed (default recipient: the client's email) and returned ONCE in `link` (copy link), never again.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: COMPLETION_MODULE, action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, reportId } = await params;
    const gate = await completionGate(auth, id, { write: "reservation" });
    if (!gate.ok) return gate.response;
    const parsed = sendRemoteSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const trialLimited = await trialEmailPrecheck(auth.companyId);
    if (trialLimited) return trialLimited;
    const result = await sendCompletionRemote({ companyId: auth.companyObjectId, project: gate.project, reportId, actor: await completionActorOf(auth, request), input: parsed.data });
    if (!result.success) return failureResponse(result);
    await recordTrialEmails(auth.companyId);
    return NextResponse.json({ success: true, item: result.data.item, link: result.data.link, emailSent: result.data.emailSent });
  } catch (error) {
    return internalError("POST /api/projects/[id]/completion-reports/[reportId]/send-remote", error);
  }
}
