import { NextRequest, NextResponse } from "next/server";

import { refuseCompletionRemote } from "@/db/repository/completion-report";
import { completionPublicGuard, COMPLETION_PUBLIC_HEADERS, publicFailure, publicJson } from "@/lib/construction/completion-http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { publicRefuseSchema } from "@/validators/completion-report.schema";

type RouteParams = { params: Promise<{ token: string }> };

/**
 * POST /api/public/completion/[token]/refuse { reason } (public-token, NO session): sent → refused (one-time: the
 * token is used), the reason is stored, managers / supervisor notified. 404 / 410 / 409 / 429 like /sign.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { token } = await params;
    const guard = await completionPublicGuard(request, token, { post: true });
    if (!guard.ok) return guard.response;
    const parsed = publicRefuseSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400, headers: COMPLETION_PUBLIC_HEADERS });
    const result = await refuseCompletionRemote({ ctx: guard.ctx, input: parsed.data, ip: getClientIp(request), userAgent: request.headers.get("user-agent") });
    if (!result.success) return publicFailure(result);
    return publicJson({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/public/completion/[token]/refuse", error);
  }
}
