import { NextRequest, NextResponse } from "next/server";

import { sendPurchaseOrderToSupplier, validateAndSendPurchaseOrder } from "@/db/repository/purchase-order";
import { withSendLock } from "@/db/repository/send-lock";
import { recordTrialEmails, trialEmailPrecheck } from "@/db/repository/trial";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { costVisible, forbidden, purchaseOrderActor } from "@/lib/materials/api";
import { createI18nKey } from "@/lib/i18n/messages";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { failureResponse, internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { sendPurchaseOrderSchema } from "@/validators/purchase-order.schema";

type RouteParams = { params: Promise<{ id: string }> };

export const maxDuration = 60;

/**
 * POST /api/purchase-orders/[id]/send {recipients? (default: the supplier's email), message?, resend?}
 * (purchaseOrders:edit): approved → sent. Renders the PDF, stores it, emails it (EN/FR by the company owner's locale)
 * with the PDF attached. Already sent → 409 unless resend: true. No recipient at all → 400 recipients.
 * `validate: true` (« Valider et envoyer », client report 27 Dec 2026 UX-21) also needs purchaseOrders:manage and an
 * order the caller may approve: draft / pending_approval → approved → sent.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const parsed = sendPurchaseOrderSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    if (parsed.data.validate && !auth.permissions.canManage) return forbidden();
    const trialLimited = await trialEmailPrecheck(auth.companyId);
    if (trialLimited) return trialLimited;
    const send = parsed.data.validate ? validateAndSendPurchaseOrder : sendPurchaseOrderToSupplier;
    const actor = await purchaseOrderActor(auth);
    // A second request while the order is being sent is refused, not sent twice.
    const locked = await withSendLock("purchase_order", id, () => send({ companyId: auth.companyObjectId, scope: auth.tenant, actor, id, input: parsed.data, ipAddress: getClientIp(request) }));
    if (!locked.ran) return NextResponse.json({ success: false, code: "already_sending", message: createI18nKey("sendDialog.errors.alreadySending") }, { status: 409 });
    const result = locked.result;
    if (!result.success) return failureResponse(result);
    await recordTrialEmails(auth.companyId);
    return NextResponse.json({ success: true, item: stripMoney(result.data, M06_MONEY_PATHS.purchaseOrder, await costVisible(auth)) });
  } catch (error) {
    return internalError("POST /api/purchase-orders/[id]/send", error);
  }
}
