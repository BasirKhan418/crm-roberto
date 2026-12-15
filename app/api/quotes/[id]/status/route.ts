import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { promoteProspectOnAcceptance } from '@/db/repository/contact';
import { updateQuoteStatusById } from '@/db/repository/quote';
import { advanceLinkedProjectOnAcceptance } from '@/db/repository/work-item';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { buildValidationError } from '@/utils/api/validation';
import { updateQuoteStatusSchema } from '@/validators/quote.schema';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'manage' });
    if (!auth.success) return auth.response;


    const body = await request.json();
    const parsed = updateQuoteStatusSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    }

    const { id } = await params;
    const result = await updateQuoteStatusById(auth.tenant, id, parsed.data);

    if (result.kind === 'not-found') {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    if (result.kind === 'invalid-transition') {
      return NextResponse.json(
        {
          success: false,
          message: createI18nKey("serverMessages.cannotChangeQuoteStatus", { from: result.from, to: result.to }),
        },
        { status: 422 }
      );
    }

    // v3 C3: accepting a quote filed in a chantier at « Prospect » moves the chantier to « Signé ».
    if (parsed.data.to === 'accepted') await advanceLinkedProjectOnAcceptance({ companyId: auth.companyId, quoteId: id });
    // « Contacts & Entreprises »: a prospect whose quote is accepted is a client.
    if (parsed.data.to === 'accepted') await promoteProspectOnAcceptance({ companyId: auth.companyId, quoteId: id });

    await createActivityLog(auth.user.id, {
      action: 'quote_status_changed',
      entityType: 'quote',
      entityName: result.quote.quoteNumber,
      entityId: result.quote._id,
      metadata: {
        from: result.from,
        to: result.to,
      },
    });

    return NextResponse.json({ success: true, data: result.quote });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error changing quote status") }, { status: 500 });
  }
}
