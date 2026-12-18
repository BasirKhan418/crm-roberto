import { NextRequest, NextResponse } from "next/server";

import { sendAmendment } from "@/db/repository/amendment";
import { recordTrialEmails, trialEmailPrecheck } from "@/db/repository/trial";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { amendmentActorOf, constructionFailure, constructionProjectGate } from "@/lib/construction/progress-amendment-http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { sendAmendmentSchema } from "@/validators/amendment.schema";

type RouteParams = { params: Promise<{ id: string; amendmentId: string }> };

// The PDF is rendered and emailed in the request (M07 Wave 1 decision; purchase-order pattern).
export const maxDuration = 60;

/**
 * POST /api/projects/[id]/amendments/[amendmentId]/send { recipients?[] (default: the client's email), message?,
 * validUntil? } (amendments:manage + projectFinancials:view): draft → sent. Allocates the number (kept forever),
 * snapshots the contract totals, renders + stores the PDF, creates the public token (hash only) and emails the link.
 * 400 no recipient / past validity; 403 without financials; 409 not a draft, no line, removal exceeding the
 * uninvoiced quantity.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "amendments", action: "manage", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id, amendmentId } = await params;
    const gate = await constructionProjectGate(auth, id, { write: true });
    if (!gate.ok) return gate.response;
    const parsed = sendAmendmentSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const trialLimited = await trialEmailPrecheck(auth.companyId);
    if (trialLimited) return trialLimited;
    const result = await sendAmendment({
      companyId: auth.companyObjectId,
      tenant: auth.tenant,
      project: gate.project,
      amendmentId,
      actor: await amendmentActorOf(auth),
      input: parsed.data,
      ipAddress: getClientIp(request),
    });
    if (!result.success) return constructionFailure(result);
    await recordTrialEmails(auth.companyId);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/projects/[id]/amendments/[amendmentId]/send", error);
  }
}
