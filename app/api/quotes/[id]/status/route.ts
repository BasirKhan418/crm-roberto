import { NextRequest, NextResponse } from 'next/server';

import { createActivityLog } from '@/db/repository/activity';
import { updateQuoteStatusById } from '@/db/repository/quote';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { buildValidationError } from '@/utils/api/validation';
import { updateQuoteStatusSchema } from '@/validators/quote.schema';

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
      return NextResponse.json({ success: false, message: 'Quote not found' }, { status: 404 });
    }

    if (result.kind === 'invalid-transition') {
      return NextResponse.json(
        {
          success: false,
          message: `Cannot change status from "${result.from}" to "${result.to}"`,
        },
        { status: 422 }
      );
    }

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
    return NextResponse.json({ success: false, message: `Error changing quote status: ${String(error)}` }, { status: 500 });
  }
}
