'use client';

/**
 * Client spec 21 Dec 2026 §2.2 / §2.4: browser upload of a tender file (original, attachment, datasheet,
 * acceptance document): presigned PUT with progress. Shared by the import dialog and the response screen.
 */
import { sendBusinessRequest } from '@/hooks/business-query';
import { TENDER_ATTACHMENT_MAX_BYTES, TENDER_ATTACHMENT_MIME_TYPES } from '@/lib/tenders/response';

export function putWithProgress(url: string, file: File, contentType: string, onProgress: (percent: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.setRequestHeader('Content-Type', contentType);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => resolve(request.status >= 200 && request.status < 300);
    request.onerror = () => resolve(false);
    request.onabort = () => resolve(false);
    request.send(file);
  });
}

export function attachmentMimeType(file: File): string {
  const type = (file.type || '').toLowerCase();
  return (TENDER_ATTACHMENT_MIME_TYPES as readonly string[]).includes(type) ? type : 'application/octet-stream';
}

export type UploadedTenderFile = { storageKey: string; fileName: string; mimeType: string; sizeBytes: number };

/** Uploads one attachment of a tender; null when it is empty, too large or the upload failed. */
export async function uploadTenderAttachment(file: File): Promise<UploadedTenderFile | null> {
  if (file.size === 0 || file.size > TENDER_ATTACHMENT_MAX_BYTES) return null;
  const mimeType = attachmentMimeType(file);
  const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>('/api/tenders/upload-presign', 'POST', {
    purpose: 'attachment',
    fileName: file.name,
    mimeType,
    sizeBytes: file.size,
  });
  if (!signed.ok) return null;
  const uploaded = await putWithProgress(signed.data.item.uploadUrl, file, mimeType, () => undefined);
  return uploaded ? { storageKey: signed.data.item.storageKey, fileName: file.name, mimeType, sizeBytes: file.size } : null;
}
