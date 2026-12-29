import { NextRequest, NextResponse } from "next/server";

import { createActivityLog } from "@/db/repository/activity";
import { promoteProspectOnAcceptance } from "@/db/repository/contact";
import { validateTender } from "@/db/repository/tender";
import { advanceLinkedProjectOnAcceptance } from "@/db/repository/work-item";
import { defaultDocumentNotes, newQuoteDefaults } from "@/lib/company-settings/server";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { customFieldsForCreate } from "@/lib/custom-fields/route-helpers";
import { resolveLocaleFromRequest } from "@/lib/i18n/locale";
import { numberingConflictResponse } from "@/lib/numbering/http";
import { internalError, readJson } from "@/lib/projects/http";
import { requireModulePermission } from "@/lib/role-matrix";
import { tenderFailureResponse, toTenderView } from "@/lib/tenders/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { validateTenderSchema } from "@/validators/tender.schema";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/tenders/[id]/validate (tenders:create AND quotes:create, feature construction): turns the reviewed
 * rows into a DRAFT quote (1:1, review order; accepted at once when the offer was, unless `asDraft`) through the regular quote creation path. Already validated →
 * 409 with the quoteId; an item without quantity → 400 with the rowIds.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "create", feature: "construction" });
    if (!auth.success) return auth.response;
    const quotes = await requireModulePermission({
      companyId: auth.companyId,
      role: auth.user.role,
      moduleKey: "quotes",
      action: "create",
      featureFlags: auth.company.featureFlags,
    });
    if (!quotes.success) return NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 });

    const { id } = await params;
    const body = await readJson(request);
    const parsed = validateTenderSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const customFields = await customFieldsForCreate({ companyId: auth.companyId, entity: "quote", input: parsed.data.customFields });
    if (!customFields.ok) return customFields.response;
    const rawLocale = body && typeof body === "object" && typeof (body as { locale?: unknown }).locale === "string" ? (body as { locale: string }).locale : null;
    const locale = resolveLocaleFromRequest(request, { rawLocale });
    const [defaults, notes] = await Promise.all([
      newQuoteDefaults({ companyId: auth.companyId, locale, paymentTerms: undefined, validityDays: undefined }),
      defaultDocumentNotes({ companyId: auth.companyId, kind: "quote", locale }),
    ]);

    const result = await validateTender({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      id,
      userId: auth.user.id,
      input: {
        clientId: parsed.data.clientId,
        date: parsed.data.date,
        defaultVatRate: parsed.data.defaultVatRate,
        title: parsed.data.title,
        projectId: parsed.data.projectId,
        billToClientId: parsed.data.billToClientId,
        terms: {
          paymentTerms: parsed.data.paymentTerms,
          paymentSchedule: parsed.data.paymentSchedule,
          retentionPercent: parsed.data.retentionPercent,
          retentionMonths: parsed.data.retentionMonths,
        },
        asDraft: parsed.data.asDraft,
      },
      quoteDefaults: { ...defaults, notes, customFields: customFields.value },
      ipAddress: getClientIp(request),
    });
    if (!result.success) return tenderFailureResponse(result);

    await createActivityLog(auth.user.id, {
      action: "quote_created",
      entityType: "quote",
      entityName: result.data.quote.quoteNumber,
      entityId: result.data.quote._id,
    });
    // Client report 24 Dec 2026 P2-03: the quote of an accepted offer is accepted: same follow-ups as « Accepter » on a quote.
    if (result.data.tender.responseStatus === "accepted" && !parsed.data.asDraft) {
      await advanceLinkedProjectOnAcceptance({ companyId: auth.companyId, quoteId: result.data.quote._id });
      await promoteProspectOnAcceptance({ companyId: auth.companyId, quoteId: result.data.quote._id });
    }
    return NextResponse.json({ success: true, quote: result.data.quote, tender: toTenderView(result.data.tender) }, { status: 201 });
  } catch (error) {
    const conflict = numberingConflictResponse(error);
    if (conflict) return conflict;
    return internalError("POST /api/tenders/[id]/validate", error);
  }
}
