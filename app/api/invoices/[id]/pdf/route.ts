import { NextRequest, NextResponse } from 'next/server';

import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { resolveLocaleFromValue } from '@/lib/i18n/locale';
import { renderInvoicePdf } from '@/lib/pdf/render-invoice';
import { createI18nKey } from "@/lib/i18n/messages";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'view' });
    if (!auth.success) return auth.response;

    const rawLocale = request.nextUrl.searchParams.get('locale');
    const locale = resolveLocaleFromValue(rawLocale, resolveLocaleFromValue(auth.user.locale, 'fr'));

    const { id } = await params;

    const rendered = await renderInvoicePdf({
      tenant: auth.tenant,
      companyId: auth.companyId,
      invoiceId: id,
      locale,
      appUrl: process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin,
    });
    if (!rendered) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.invoiceNotFound") }, { status: 404 });
    }
    const { buffer: pdfBuffer, fileName: attachmentFilename } = rendered;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${attachmentFilename}"`,
      },
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: unexpectedErrorMessage(error, "Error generating invoice PDF") }, { status: 500 });
  }
}
