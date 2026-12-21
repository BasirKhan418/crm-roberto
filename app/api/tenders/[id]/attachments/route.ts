import { NextRequest, NextResponse } from "next/server";

import { addTenderAttachments, attachmentRecord } from "@/db/repository/tender-response";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { internalError, readJson } from "@/lib/projects/http";
import { checkTenderAttachments } from "@/lib/tenders/attachments-server";
import { tenderFailureResponse, toTenderView } from "@/lib/tenders/http";
import { buildValidationError } from "@/utils/api/validation";
import { addTenderAttachmentsSchema } from "@/validators/tender.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/tenders/[id]/attachments (tenders:edit, feature construction) — client spec 21 Dec 2026 §2.2 / §2.4:
 * adds files already uploaded with POST /api/tenders/upload-presign (purpose "attachment"): plans, specifications,
 * datasheets of a position (rowId). Each file must exist under the company's tenders area.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = addTenderAttachmentsSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const checked = await checkTenderAttachments(auth.companyId, parsed.data.attachments);
    if (!checked.ok) {
      const message = createI18nKey(checked.messageKey);
      const field = `attachments.${checked.index}`;
      return NextResponse.json({ success: false, message, errors: [{ field, message, code: "custom" }], fieldErrors: { [field]: [message] }, missingFields: [] }, { status: 400 });
    }
    const result = await addTenderAttachments({
      companyId: auth.companyObjectId,
      id,
      actorId: auth.user.id,
      attachments: checked.attachments.map((attachment) => attachmentRecord(attachment, auth.user.id)),
    });
    if (!result.success) return tenderFailureResponse(result);
    return NextResponse.json({ success: true, tender: toTenderView(result.data) }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/tenders/[id]/attachments", error);
  }
}
