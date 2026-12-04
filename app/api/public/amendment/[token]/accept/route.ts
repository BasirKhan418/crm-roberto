import { NextRequest, NextResponse } from "next/server";

import { acceptPublicAmendment } from "@/db/repository/amendment-public";
import { amendmentTokenRateLimited, publicFailure, publicJson, safeDecodeToken } from "@/lib/construction/progress-amendment-http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { publicAcceptAmendmentSchema } from "@/validators/amendment.schema";

type RouteParams = { params: Promise<{ token: string }> };

// The signed PDF is rendered and archived in the request (M07 Wave 1 decision).
export const maxDuration = 60;

/**
 * POST /api/public/amendment/[token]/accept { signerName, signatureDataUrl } (public-token): the customer accepts and
 * signs. One transaction claims the decision (exactly one of two concurrent accepts wins, the other gets 409),
 * stores the signature and applies the amendment to the work items; the signed PDF is archived afterwards.
 * 400 invalid signature (PNG data URL ≤ 300 KB, not blank) or body; 404 unknown; 409 already answered (or the
 * amendment can no longer be applied); 410 expired / cancelled; 429 rate limit.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const token = safeDecodeToken((await params).token);
    const limited = await amendmentTokenRateLimited(token);
    if (limited) return limited;
    const parsed = publicAcceptAmendmentSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400, headers: { "Cache-Control": "no-store" } });
    const result = await acceptPublicAmendment({ token, input: parsed.data, ip: getClientIp(request), userAgent: request.headers.get("user-agent") });
    if (!result.success) return publicFailure(result);
    return publicJson({ success: true, ...result.data });
  } catch (error) {
    return internalError("POST /api/public/amendment/[token]/accept", error);
  }
}
