import { NextRequest, NextResponse } from "next/server";

import { publicPreviewUrl, publicStateFailure } from "@/db/repository/completion-report";
import { completionPublicGuard, COMPLETION_PUBLIC_HEADERS, publicFailure } from "@/lib/construction/completion-http";
import { internalError } from "@/lib/projects/http";
import { isMissingFile, missingFileResponse } from "@/lib/storage/missing-file";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * GET /api/public/completion/[token]/preview (public-token, NO session): 302 to a presigned GET (300 s) of the
 * unsigned preview PDF while the link is usable. 404 / 410 / 409 / 429 like GET /api/public/completion/[token].
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token } = await params;
    const guard = await completionPublicGuard(request, token);
    if (!guard.ok) return guard.response;
    const failure = publicStateFailure(guard.ctx.report);
    if (failure) return publicFailure(failure);
    const response = NextResponse.redirect(await publicPreviewUrl(guard.ctx), 302);
    for (const [key, value] of Object.entries(COMPLETION_PUBLIC_HEADERS)) response.headers.set(key, value);
    return response;
  } catch (error) {
    if (isMissingFile(error)) return missingFileResponse();
    return internalError("GET /api/public/completion/[token]/preview", error);
  }
}
