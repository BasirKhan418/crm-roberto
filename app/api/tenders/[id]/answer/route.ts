import { NextRequest, NextResponse } from "next/server";

import DocumentModel from "@/db/models/Document";
import { withSendLock } from "@/db/repository/send-lock";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError, readJson } from "@/lib/projects/http";
import { checkRecipients } from "@/lib/send/recipients";
import { sendTenderAnswer, type CompanyDocumentLoader } from "@/lib/tenders/answer";
import { tenderFailureResponse, toTenderView } from "@/lib/tenders/http";
import { createI18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { tenderAnswerSchema } from "@/validators/tender.schema";

type RouteParams = { params: Promise<{ id: string }> };

/** §2.6: company administrative documents (insurance, certificates) attached in one click. */
const loadCompanyDocuments: CompanyDocumentLoader = async ({ companyId, ids }) => {
  const documents = await DocumentModel.find({ _id: { $in: ids }, companyId, deletedAt: null })
    .select("name versions currentVersion")
    .lean<Array<{ name: string; currentVersion?: number; versions?: Array<{ version: number; storageKey: string; fileName: string; mimeType: string }> }>>();
  return documents.flatMap((document) => {
    const versions = document.versions ?? [];
    const current = versions.find((version) => version.version === document.currentVersion) ?? versions[versions.length - 1];
    return current ? [{ fileName: current.fileName || document.name, mimeType: current.mimeType, storageKey: current.storageKey }] : [];
  });
};

/**
 * POST /api/tenders/[id]/answer (tenders:edit, feature construction) — client spec 21 Dec 2026 §2.4: sends the
 * answer to the general contractor (À + Cc through the shared send window, one e-mail per address, send history)
 * with the files chosen (priced bordereau, cover letter, datasheets, company documents); the tender becomes
 * « Répondu ». Each tender received is answered on its own.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = tenderAnswerSchema.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const recipients = checkRecipients({ to: parsed.data.to, cc: parsed.data.cc });
    if (!recipients.ok) {
      const message = createI18nKey(recipients.messageKey);
      return NextResponse.json({ success: false, message, errors: [{ field: recipients.field, message, code: "custom" }], fieldErrors: { [recipients.field]: [message] } }, { status: 400 });
    }
    const { to, cc } = recipients.value;
    // Client report 27 Dec 2026: a second request while the answer is being sent is refused, not sent twice.
    const send = await withSendLock("tender_response", id, () =>
      sendTenderAnswer({
        companyId: auth.companyObjectId,
        id,
        actorId: auth.user.id,
        to,
        cc,
        subject: parsed.data.subject,
        message: parsed.data.message,
        attachments: parsed.data.attachments,
        loadCompanyDocuments,
        ipAddress: getClientIp(request),
      }),
    );
    if (!send.ran) return NextResponse.json({ success: false, code: "already_sending", message: createI18nKey("sendDialog.errors.alreadySending") }, { status: 409 });
    const result = send.result;
    if (!result.success) return tenderFailureResponse(result);
    return NextResponse.json({ success: true, sendId: result.data.sendId, tender: toTenderView(result.data.tender) });
  } catch (error) {
    return internalError("POST /api/tenders/[id]/answer", error);
  }
}
