import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';

import { issueInvoice } from '@/db/repository/invoice-issue';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { createI18nKey } from '@/lib/i18n/messages';
import { unexpectedErrorMessage } from '@/lib/i18n/server-messages';
import { numberingConflictResponse } from '@/lib/numbering/http';
import { trialErrorResponse } from '@/lib/trial/http';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * Client report 17 Dec 2026 (I8): POST /api/invoices/[id]/issue { confirmMissingAddress?: boolean }.
 * Turns a draft into an issued invoice (number allocated, document locked). 422 missing_client_address when the
 * client has no address and the user did not confirm; 409 when the invoice is already issued.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'edit' });
    if (!auth.success) return auth.response;

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ success: false, message: createI18nKey('serverMessages.invoiceNotFound') }, { status: 404 });
    }
    const body = (await request.json().catch(() => ({}))) as { confirmMissingAddress?: unknown };
    const result = await issueInvoice({
      tenant: auth.tenant,
      userId: auth.user.id,
      invoiceId: id,
      confirmMissingAddress: body?.confirmMissingAddress === true,
    });
    if (!result.ok) {
      return NextResponse.json({ success: false, code: result.code, message: result.message }, { status: result.status });
    }
    return NextResponse.json({ success: true, data: { _id: id, invoiceNumber: result.invoiceNumber } });
  } catch (error) {
    const trialAnswer = trialErrorResponse(error);
    if (trialAnswer) return trialAnswer;
    const conflict = numberingConflictResponse(error);
    if (conflict) return conflict;
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, 'Error issuing invoice') }, { status: 500 });
  }
}
