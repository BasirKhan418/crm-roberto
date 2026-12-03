import { NextRequest } from "next/server";

import { publicCompletionView, publicStateFailure } from "@/db/repository/completion-report";
import { completionPublicGuard, publicFailure, publicJson } from "@/lib/construction/completion-http";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * GET /api/public/completion/[token] (public-token, NO session): the report the customer is asked to sign + a
 * preview PDF link (…/preview → 302 to a presigned URL valid 300 s). 404 unknown token / company suspended / construction off; 410 expired or replaced;
 * 409 already signed / refused (with `state`); 429 rate limited. No ids, emails, storage keys or internal fields;
 * no money when CompanySettings.billing.hideAmountsOnCompletion.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { token } = await params;
    const guard = await completionPublicGuard(request, token);
    if (!guard.ok) return guard.response;
    const failure = publicStateFailure(guard.ctx.report);
    if (failure) return publicFailure(failure);
    return publicJson({ success: true, item: await publicCompletionView(guard.ctx, token) });
  } catch (error) {
    return internalError("GET /api/public/completion/[token]", error);
  }
}
