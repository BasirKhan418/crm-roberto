import { NextRequest, NextResponse } from 'next/server';

import { authorizeSelfRoute } from '@/lib/company-route-access';
import { createI18nKey as i18nKey } from '@/lib/i18n/messages';
import { buildPublicObjectUrl, DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from '@/lib/storage/driver';
import { buildCompanyStorageKey, type StorageArea } from '@/lib/storage/keys';
import { validateUpload } from '@/lib/storage/limits';
import { buildPrivateStoragePlaceholderUrl } from '@/lib/storage/private-file-urls';

const URL_EXPIRES_IN_SECONDS = DEFAULT_PRESIGN_EXPIRES_SECONDS;

interface PresignBody {
  fileName?: string;
  fileType?: string;
  folder?: string;
  fileSize?: number;
}

/**
 * Maps the folder the UI asks for to a storage area. Logos and catalogue images stay public (PDFs,
 * emails and <img> tags embed them); client attachments are private (served by
 * /api/clients/[id]/attachments/[attachmentId]/file).
 */
function resolveArea(rawFolder: string | undefined): { area: StorageArea; isPublic: boolean } {
  const folder = String(rawFolder || '').trim().replace(/^\/+/, '');
  if (folder === 'logos') return { area: 'logos', isPublic: true };
  if (folder === 'catalogue') return { area: 'catalogue', isPublic: true };
  if (folder === 'clients' || folder.startsWith('clients/')) return { area: 'client-attachments', isPublic: false };
  return { area: 'uploads', isPublic: true };
}

/**
 * Presigned PUT for UI uploads. M01/B6: key = companies/<session companyId>/<area>/<yyyy>/<mm>/<uuid>-<name>;
 * content type and declared size are checked against lib/storage/limits.ts.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;

    const body = (await request.json().catch(() => ({}))) as PresignBody;
    const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
    const fileType = typeof body.fileType === 'string' ? body.fileType.trim() : '';

    if (!fileName || !fileType) {
      return NextResponse.json({ success: false, message: 'fileName and fileType are required' }, { status: 400 });
    }

    const { area, isPublic } = resolveArea(body.folder);
    const check = validateUpload({ area, contentType: fileType, sizeBytes: typeof body.fileSize === 'number' ? body.fileSize : null });
    if (!check.ok) {
      return NextResponse.json({ success: false, message: check.message, reason: check.reason }, { status: 400 });
    }

    const key = buildCompanyStorageKey({ companyId: auth.companyId, area, fileName });
    const uploadUrl = await getStorageDriver().presignPut({
      key,
      contentType: fileType,
      expiresIn: URL_EXPIRES_IN_SECONDS,
      cacheControl: 'max-age=31536000',
    });
    const fileUrl = isPublic ? buildPublicObjectUrl(key) : buildPrivateStoragePlaceholderUrl(key);

    return NextResponse.json({
      success: true,
      uploadUrl,
      fileUrl,
      key,
      expiresIn: URL_EXPIRES_IN_SECONDS,
    });
  } catch (error) {
    console.error('[POST /api/upload]', error);
    return NextResponse.json({ success: false, message: i18nKey('validation.uploadUrlFailed') }, { status: 500 });
  }
}
