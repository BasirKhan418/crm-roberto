'use client';

import { sendBusinessRequest } from '@/hooks/business-query';

const EXTENSION_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  heif: 'image/heic',
  webp: 'image/webp',
};

/** Declared type of a picked file: the browser's type, else from the extension (iOS often leaves HEIC untyped). */
export function fileMimeType(file: Pick<File, 'name' | 'type'>): string {
  const type = (file.type || '').toLowerCase();
  if (type === 'image/heif') return 'image/heic';
  if (type) return type;
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_TYPES[extension] ?? 'application/octet-stream';
}

export type PrivateUploadResult = { ok: true; storageKey: string; fileName: string; mimeType: string; sizeBytes: number } | { ok: false; message: string };

/**
 * M05/F2: private upload through a presign route (POST {fileName, mimeType, sizeBytes} → {item: {uploadUrl,
 * storageKey}}) and a PUT of the bytes. Used for absence attachments (/api/absences/upload-presign) and checklist
 * photos (/api/checklists/upload-presign). The storage key is only sent back to the server that issued it.
 */
export async function uploadPrivateFile(presignPath: string, file: File): Promise<PrivateUploadResult> {
  const mimeType = fileMimeType(file);
  const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>(presignPath, 'POST', {
    fileName: file.name,
    mimeType,
    sizeBytes: file.size,
  });
  if (!signed.ok) return { ok: false, message: signed.errors?.[0]?.message ?? signed.message };
  try {
    const response = await fetch(signed.data.item.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: file });
    if (!response.ok) return { ok: false, message: 'common.genericErrorRefresh' };
  } catch {
    return { ok: false, message: 'common.genericErrorRefresh' };
  }
  return { ok: true, storageKey: signed.data.item.storageKey, fileName: file.name, mimeType, sizeBytes: file.size };
}
