import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { duplicateQuoteById } from '@/db/repository/quote';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { numberingConflictResponse } from '@/lib/numbering/http';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";
import { trialErrorResponse } from '@/lib/trial/http';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'create' });
    if (!auth.success) return auth.response;


    const { id } = await params;
    const result = await duplicateQuoteById(auth.tenant, id, auth.user.id, auth.companyId);

    if (result.kind === 'not-found') {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.quoteNotFound") }, { status: 404 });
    }

    // Activity log should not block duplication if a stale runtime model is loaded.
    try {
      await createActivityLog(auth.user.id, {
        action: 'quote_duplicated',
        entityType: 'quote',
        entityName: result.quote.quoteNumber,
        entityId: result.quote._id,
        metadata: {
          sourceQuoteId: result.sourceQuoteId,
        },
      });
    } catch (activityError) {
      console.warn('Quote duplicated, but activity log failed:', activityError);
    }

    return NextResponse.json({ success: true, data: result.quote }, { status: 201 });
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    const conflict = numberingConflictResponse(error);
    if (conflict) return conflict;
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error duplicating quote") }, { status: 500 });
  }
}
