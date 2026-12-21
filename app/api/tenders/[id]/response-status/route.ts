import { NextRequest, NextResponse } from "next/server";

import { attachmentRecord, setTenderResponseStatus } from "@/db/repository/tender-response";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError, readJson } from "@/lib/projects/http";
import { checkTenderAttachments } from "@/lib/tenders/attachments-server";
import { tenderFailureResponse, toTenderView } from "@/lib/tenders/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { tenderResponseStatusSchema } from "@/validators/tender.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/tenders/[id]/response-status (tenders:edit, feature construction) — client spec 21 Dec 2026 §2.5:
 * Reçu → En chiffrage → Répondu → Accepté / Refusé / Sans suite. « Accepté » records the channel (phone, e-mail, on
 * site, written order), the date, the contact and an optional document; « Refusé » / « Sans suite » an optional
 * reason. The CRM never moves a tender by itself to a closed status.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = tenderResponseStatusSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    let acceptanceAttachment = null;
    const document = parsed.data.acceptance?.attachment;
    if (document) {
      const checked = await checkTenderAttachments(auth.companyId, [document]);
      if (!checked.ok) {
        const message = createI18nKey(checked.messageKey);
        const field = "acceptance.attachment";
        return NextResponse.json({ success: false, message, errors: [{ field, message, code: "custom" }], fieldErrors: { [field]: [message] }, missingFields: [] }, { status: 400 });
      }
      acceptanceAttachment = attachmentRecord(checked.attachments[0], auth.user.id, "acceptance");
    }
    const result = await setTenderResponseStatus({ companyId: auth.companyObjectId, id, actorId: auth.user.id, input: parsed.data, acceptanceAttachment, ipAddress: getClientIp(request) });
    if (!result.success) return tenderFailureResponse(result);
    return NextResponse.json({ success: true, tender: toTenderView(result.data) });
  } catch (error) {
    return internalError("POST /api/tenders/[id]/response-status", error);
  }
}
