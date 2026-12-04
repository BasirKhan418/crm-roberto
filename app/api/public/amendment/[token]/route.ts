import { NextRequest } from "next/server";

import { getPublicAmendment } from "@/db/repository/amendment-public";
import { amendmentTokenRateLimited, publicFailure, publicJson, safeDecodeToken } from "@/lib/construction/progress-amendment-http";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * GET /api/public/amendment/[token] (public-token, no session): the amendment the customer is asked to approve —
 * company branding, project, lines and totals, contract before / after, state (open | accepted | refused) and a
 * presigned PDF URL (≤ 300 s). The company comes only from the amendment record. 404 unknown token / suspended
 * company / construction off; 410 expired or cancelled; 429 after 10 requests per minute on the token.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const token = safeDecodeToken((await params).token);
    const limited = await amendmentTokenRateLimited(token);
    if (limited) return limited;
    const result = await getPublicAmendment(token);
    if (!result.success) return publicFailure(result);
    return publicJson({ success: true, ...result.data });
  } catch (error) {
    return internalError("GET /api/public/amendment/[token]", error);
  }
}
