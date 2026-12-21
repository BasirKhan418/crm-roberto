'use client';

/**
 * Client-side: files one document in the CRM (signed upload URL → PUT the file → create the Document) and returns
 * its id. Used where a screen attaches a document in place (bank guarantee §4.1, …). Errors are API message keys.
 */
import { sendBusinessRequest } from '@/hooks/business-query';
import { guessDocumentMimeType } from '@/lib/documents/constants';
import { putWithProgress } from '@/lib/tenders/upload-client';

export type UploadedDocument = { ok: true; id: string; name: string; downloadUrl: string | null } | { ok: false; message: string | null };

export async function uploadDocumentFile(params: { file: File; name: string; projectId?: string | null; categoryId?: string | null }): Promise<UploadedDocument> {
  const mimeType = params.file.type || guessDocumentMimeType(params.file.name) || 'application/octet-stream';
  const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>('/api/documents/upload-url', 'POST', {
    fileName: params.file.name,
    mimeType,
    size: params.file.size,
    projectId: params.projectId ?? null,
  });
  if (!signed.ok) return { ok: false, message: signed.message ?? null };
  if (!(await putWithProgress(signed.data.item.uploadUrl, params.file, mimeType, () => undefined))) return { ok: false, message: null };
  const created = await sendBusinessRequest<{ item: { _id: string; name: string; downloadUrl?: string | null } }>('/api/documents', 'POST', {
    storageKey: signed.data.item.storageKey,
    name: params.name.trim() || params.file.name,
    categoryId: params.categoryId ?? null,
    projectId: params.projectId ?? null,
    fileName: params.file.name,
    mimeType,
  });
  if (!created.ok) return { ok: false, message: created.message ?? null };
  return { ok: true, id: created.data.item._id, name: created.data.item.name, downloadUrl: created.data.item.downloadUrl ?? null };
}
