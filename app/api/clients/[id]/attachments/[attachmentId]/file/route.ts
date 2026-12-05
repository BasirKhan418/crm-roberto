import { NextRequest, NextResponse } from 'next/server';

import { getClientAttachmentFile } from '@/db/repository/attachment';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { authorizeFileDownload } from '@/lib/storage/authorize-file';
import { createI18nKey } from "@/lib/i18n/messages";

export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ id: string; attachmentId: string }>;
}

function buildUnauthorizedResponse(request: NextRequest) {
  const loginUrl = new URL('/login', request.url);
  loginUrl.searchParams.set('next', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(loginUrl);
}

/**
 * M01/B6: authorized download of a client attachment. Opened by links/images in the browser, so an
 * unauthenticated call redirects to /login like the other file routes; another company's id → 404.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const access = await authorizeCompanyRoute({ moduleKey: 'clients', action: 'view' });
    if (!access.success) {
      return access.response.status === 401 ? buildUnauthorizedResponse(request) : access.response;
    }

    const { id, attachmentId } = await params;
    const file = await getClientAttachmentFile(access.tenant, id, attachmentId);
    if (!file) {
      return NextResponse.json({ success: false, message: createI18nKey("serverMessages.attachmentNotFound") }, { status: 404 });
    }

    const download = await authorizeFileDownload({
      companyId: access.companyId,
      // A legacy record without companyId only matched through the owner fallback of this company's scope.
      fileRecord: { companyId: file.companyId ?? access.companyObjectId },
      key: file.s3Key,
      fileName: file.fileName,
      contentType: file.fileType,
      disposition: 'inline',
    });
    return download.response;
  } catch (error) {
    console.error('[GET /api/clients/[id]/attachments/[attachmentId]/file]', error);
    return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
  }
}
