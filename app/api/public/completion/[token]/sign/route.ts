import { NextRequest, NextResponse } from "next/server";

import { signCompletionRemote } from "@/db/repository/completion-report";
import { completionPublicGuard, COMPLETION_PUBLIC_HEADERS, publicFailure, publicJson } from "@/lib/construction/completion-http";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { publicSignSchema } from "@/validators/completion-report.schema";
import { projectWriteFailure } from "@/lib/projects/write-guard";

export const maxDuration = 60;

type RouteParams = { params: Promise<{ token: string }> };

/**
 * POST /api/public/completion/[token]/sign { signerName, signatureDataUrl, customerComments?, reservations?[{description}] }
 * (public-token, NO session): sent → signed, the same finalisation as on site (method "remote"; the customer's
 * reservations are appended and marked in the PDF). Codes like app/api/sign/[token]: 404 unknown, 410 expired /
 * replaced, 409 already decided (also the loser of a concurrent signature), 400 invalid signature, 429 rate limited.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { token } = await params;
    const guard = await completionPublicGuard(request, token, { post: true });
    if (!guard.ok) return guard.response;
    {
      // Client report 18 Dec 2026 I4: the report of a cancelled project is no longer signed (a closed one still is).
      const readOnly = await projectWriteFailure(guard.ctx.company._id, guard.ctx.project._id, "reservation");
      if (readOnly) return publicFailure(readOnly);
    }
    const parsed = publicSignSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400, headers: COMPLETION_PUBLIC_HEADERS });
    const result = await signCompletionRemote({ ctx: guard.ctx, input: parsed.data, ip: getClientIp(request), userAgent: request.headers.get("user-agent") });
    if (!result.success) return publicFailure(result);
    return publicJson({ success: true, item: result.data });
  } catch (error) {
    return internalError("POST /api/public/completion/[token]/sign", error);
  }
}
