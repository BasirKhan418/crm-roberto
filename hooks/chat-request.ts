'use client';

import { chatFileMimeType } from '@/lib/chat/ui-files';
import { readQuotaDetails, type QuotaDetails } from '@/lib/chat/ui-messages';

/**
 * M06/F4: JSON request of the chat screens. Like sendBusinessRequest (never throws for HTTP errors) but keeps the
 * 402 quota body { metric, quota, used } so the toast can show the usage numbers.
 */
export type ChatRequestResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; message: string; errors?: Array<{ field: string; message: string }>; quota: QuotaDetails | null };

export async function chatRequest<T = Record<string, unknown>>(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<ChatRequestResult<T>> {
  try {
    const response = await fetch(url, {
      method,
      cache: 'no-store',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as T & { message?: string; errors?: Array<{ field: string; message: string }> };
    if (!response.ok) {
      return { ok: false, status: response.status, message: payload.message ?? `HTTP ${response.status}`, errors: payload.errors, quota: response.status === 402 ? readQuotaDetails(payload) : null };
    }
    return { ok: true, status: response.status, data: payload };
  } catch {
    return { ok: false, status: 0, message: 'common.genericErrorRefresh', quota: null };
  }
}

export type ChatUploadedFile = { storageKey: string; originalName: string; mimeType: string; durationSec?: number };
export type ChatUploadResult = { ok: true; file: ChatUploadedFile } | { ok: false; failure: Extract<ChatRequestResult<unknown>, { ok: false }> };

/**
 * Presign (POST {fileName, mimeType, size} → { item: { uploadUrl, storageKey } }) then PUT of the bytes. The storage
 * key only goes back to the API that issued it (the message POST). `presignPath` is the internal thread route or the
 * external portal's own route.
 */
export async function uploadChatFile(presignPath: string, file: Blob, fileName: string, mimeType = chatFileMimeType({ name: fileName, type: file.type })): Promise<ChatUploadResult> {
  const signed = await chatRequest<{ item: { uploadUrl: string; storageKey: string } }>(presignPath, 'POST', { fileName, mimeType, size: file.size });
  if (!signed.ok) return { ok: false, failure: signed };
  try {
    const response = await fetch(signed.data.item.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: file });
    if (!response.ok) return { ok: false, failure: { ok: false, status: response.status, message: 'common.genericErrorRefresh', quota: null } };
  } catch {
    return { ok: false, failure: { ok: false, status: 0, message: 'common.genericErrorRefresh', quota: null } };
  }
  return { ok: true, file: { storageKey: signed.data.item.storageKey, originalName: fileName, mimeType } };
}
