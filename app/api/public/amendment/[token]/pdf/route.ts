import { NextRequest, NextResponse } from "next/server";

import { getPublicAmendmentPdfUrl } from "@/db/repository/amendment-public";
import { amendmentTokenRateLimited, publicFailure, safeDecodeToken } from "@/lib/construction/progress-amendment-http";
import { internalError } from "@/lib/projects/http";
import { isMissingFile, missingFileResponse } from "@/lib/storage/missing-file";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * GET /api/public/amendment/[token]/pdf (public-token, no session): 302 to a presigned GET (≤ 300 s) made at the click,
 * so the button of the page works however long the page stays open. 404 / 410 / 429 like GET /api/public/amendment/[token].
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const token = safeDecodeToken((await params).token);
    const limited = await amendmentTokenRateLimited(token);
    if (limited) return limited;
    const result = await getPublicAmendmentPdfUrl(token);
    if (!result.success) return publicFailure(result);
    const response = NextResponse.redirect(result.url, 302);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  } catch (error) {
    if (isMissingFile(error)) return missingFileResponse();
    return internalError("GET /api/public/amendment/[token]/pdf", error);
  }
}
