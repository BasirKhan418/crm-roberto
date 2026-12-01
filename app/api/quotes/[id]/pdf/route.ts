import { NextRequest, NextResponse } from 'next/server';

import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { resolveLocaleFromRequest } from '@/lib/i18n/locale';
import { renderQuotePdf } from '@/lib/pdf/render-quote';

export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'quotes', action: 'view' });
    if (!auth.success) return auth.response;

    const rawLocale = request.nextUrl.searchParams.get('locale');
    const locale = resolveLocaleFromRequest(request, { rawLocale });

    const { id } = await params;
    const rendered = await renderQuotePdf({ tenant: auth.tenant, companyId: auth.companyId, userId: auth.user.id, quoteId: id, locale });
    if (!rendered) {
      return NextResponse.json({ success: false, message: 'Quote not found' }, { status: 404 });
    }
    const { buffer: pdfBuffer, fileName } = rendered;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileName}"`,
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: `Error generating quote PDF: ${String(error)}` }, { status: 500 });
  }
}
