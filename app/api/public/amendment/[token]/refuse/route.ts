import { NextRequest, NextResponse } from "next/server";

import { refusePublicAmendment } from "@/db/repository/amendment-public";
import { amendmentTokenRateLimited, publicFailure, publicJson, safeDecodeToken } from "@/lib/construction/progress-amendment-http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { publicRefuseAmendmentSchema } from "@/validators/amendment.schema";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * POST /api/public/amendment/[token]/refuse { reason } (public-token): the customer refuses. The work items are not
 * touched; the managers are notified. 400 missing reason; 404 unknown; 409 already answered; 410 expired /
 * cancelled; 429 rate limit.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const token = safeDecodeToken((await params).token);
    const limited = await amendmentTokenRateLimited(token);
    if (limited) return limited;
    const parsed = publicRefuseAmendmentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400, headers: { "Cache-Control": "no-store" } });
    const result = await refusePublicAmendment({ token, input: parsed.data, ip: getClientIp(request), userAgent: request.headers.get("user-agent") });
    if (!result.success) return publicFailure(result);
    return publicJson({ success: true, ...result.data });
  } catch (error) {
    return internalError("POST /api/public/amendment/[token]/refuse", error);
  }
}
