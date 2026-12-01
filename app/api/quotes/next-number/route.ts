import { NextResponse } from 'next/server';

import { previewNextQuoteNumber } from '@/db/repository/quote';
import { authorizeCompanyRoute } from '@/lib/company-route-access';

/** Preview of the next per-company quote number (Counter `quote:<year>` + 1); does not consume it. */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'create' });
    if (!auth.success) return auth.response;

    const quoteNumber = await previewNextQuoteNumber(auth.companyObjectId);

    return NextResponse.json({ quoteNumber });
  } catch (error) {
    return NextResponse.json({ message: `Error generating next quote number: ${String(error)}` }, { status: 500 });
  }
}
