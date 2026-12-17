'use client';

import { useCallback, useState } from 'react';

import { apiMessageText } from '@/hooks/business-query';
import type { TranslationLocale } from '@/lib/i18n/messages';
import {
  buildCreateMediaBody,
  canReuseDraft,
  captureHint,
  isAcceptedMediaType,
  mediaKindForMime,
  mediaMimeType,
  readQuotaFailure,
  type QuotaFailure,
  type UploadFileKind,
  type UploadStatus,
  type UploaderDetails,
} from '@/lib/media/ui-upload';

export type UploadChip = {
  id: string;
  file: File;
  name: string;
  sizeBytes: number;
  mimeType: string;
  kind: UploadFileKind;
  status: UploadStatus;
  progress: number;
  /** Translated error of the last attempt. */
  error: string | null;
  /** Presign result kept for a retry of the finalisation only (canReuseDraft). */
  draft: { storageKey: string; mediaDraftToken: string; signedAt: number; uploaded: boolean } | null;
};

type JsonResult = { status: number; body: Record<string, unknown> };

async function postJson(url: string, body: unknown): Promise<JsonResult> {
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: response.status, body: payload };
  } catch {
    return { status: 0, body: {} };
  }
}

/** PUT of the original bytes to the presigned URL with progress events (fetch has no upload progress). */
function putWithProgress(url: string, file: File, contentType: string, onProgress: (percent: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.setRequestHeader('Content-Type', contentType);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => resolve(request.status >= 200 && request.status < 300);
    request.onerror = () => resolve(false);
    request.onabort = () => resolve(false);
    request.send(file);
  });
}

const errorText = (locale: TranslationLocale, result: JsonResult) => {
  const errors = result.body.errors as Array<{ message?: string }> | undefined;
  return apiMessageText(locale, errors?.[0]?.message ?? (typeof result.body.message === 'string' ? result.body.message : null));
};

let chipCounter = 0;

/** M07/F1–F2 (additive): `mediaIds` = the ProjectMedia ids created by this run (progress / amendment photos attach them). */
export type QueueRunResult = {
  done: number;
  failed: number;
  quota: QuotaFailure | null;
  mediaIds: string[];
  /** Client report 17 Dec 2026 I13/R27 (additive): chip ids of the files that failed in this run. */
  failedIds: string[];
};

/**
 * M06/F3: the uploader's file queue. Each file: POST /media/presign → XHR PUT (progress) → POST /media with the
 * shared details. Files run `concurrency` at a time (1 on phones, 2 on desktop), originals are sent as they are.
 * A 402 stops the batch (every remaining file would fail the same way) and is returned for one clear toast.
 */
export function useMediaUploadQueue(params: { projectId: string; locale: TranslationLocale; notAcceptedText: string; uploadFailedText: string }) {
  const { projectId, locale, notAcceptedText, uploadFailedText } = params;
  const [chips, setChips] = useState<UploadChip[]>([]);
  const [running, setRunning] = useState(false);

  const patch = useCallback((id: string, next: Partial<UploadChip>) => {
    setChips((current) => current.map((chip) => (chip.id === id ? { ...chip, ...next } : chip)));
  }, []);

  const addFiles = useCallback(
    (files: FileList | File[] | null | undefined) => {
      const list = Array.from(files ?? []);
      if (list.length === 0) return;
      setChips((current) => [
        ...current,
        ...list.map((file): UploadChip => {
          const mimeType = mediaMimeType(file);
          const accepted = isAcceptedMediaType(mimeType);
          chipCounter += 1;
          return {
            id: `upload-${chipCounter}`,
            file,
            name: file.name || 'file',
            sizeBytes: file.size,
            mimeType,
            kind: mediaKindForMime(mimeType),
            status: accepted ? 'queued' : 'failed',
            progress: 0,
            error: accepted ? null : notAcceptedText,
            draft: null,
          };
        }),
      ]);
    },
    [notAcceptedText]
  );

  const remove = useCallback((id: string) => setChips((current) => current.filter((chip) => chip.id !== id || chip.status === 'uploading' || chip.status === 'saving')), []);
  const clear = useCallback(() => setChips([]), []);

  /** One file, end to end. */
  const processOne = useCallback(
    async (chip: UploadChip, details: UploaderDetails): Promise<{ ok: boolean; quota: QuotaFailure | null; message: string | null; mediaId?: string | null }> => {
      let draft = canReuseDraft(chip.draft, Date.now()) ? chip.draft : null;
      if (!draft) {
        patch(chip.id, { status: 'uploading', progress: 0, error: null, draft: null });
        const signed = await postJson(`/api/projects/${projectId}/media/presign`, { fileName: chip.name.slice(0, 200), mimeType: chip.mimeType, sizeBytes: chip.sizeBytes, kind: chip.kind });
        if (signed.status === 402) {
          const message = errorText(locale, signed);
          patch(chip.id, { status: 'failed', error: message });
          return { ok: false, quota: readQuotaFailure(signed.body), message };
        }
        const item = signed.body.item as { uploadUrl?: string; storageKey?: string; mediaDraftToken?: string } | undefined;
        if (signed.status !== 200 || !item?.uploadUrl || !item.storageKey || !item.mediaDraftToken) {
          const message = signed.status === 0 ? uploadFailedText : errorText(locale, signed);
          patch(chip.id, { status: 'failed', error: message });
          return { ok: false, quota: null, message };
        }
        const signedAt = Date.now();
        const stored = await putWithProgress(item.uploadUrl, chip.file, chip.mimeType, (progress) => patch(chip.id, { progress }));
        if (!stored) {
          patch(chip.id, { status: 'failed', error: uploadFailedText });
          return { ok: false, quota: null, message: uploadFailedText };
        }
        draft = { storageKey: item.storageKey, mediaDraftToken: item.mediaDraftToken, signedAt, uploaded: true };
      }
      patch(chip.id, { status: 'saving', progress: 100, draft });
      const body = buildCreateMediaBody(details, { kind: chip.kind, storageKey: draft.storageKey, mediaDraftToken: draft.mediaDraftToken, capturedAt: captureHint(chip.file, chip.kind, Date.now()) });
      if (!body.ok) {
        const message = apiMessageText(locale, Object.values(body.errors)[0]);
        patch(chip.id, { status: 'failed', error: message });
        return { ok: false, quota: null, message };
      }
      const created = await postJson(`/api/projects/${projectId}/media`, body.body);
      if (created.status === 201) {
        patch(chip.id, { status: 'done', error: null });
        const createdItem = created.body.item as { _id?: unknown } | undefined;
        return { ok: true, quota: null, message: null, mediaId: typeof createdItem?._id === 'string' ? createdItem._id : null };
      }
      // A refused finalisation (expired token, quota, …) needs a fresh presign on retry, except a network error.
      const message = created.status === 0 ? uploadFailedText : errorText(locale, created);
      patch(chip.id, { status: 'failed', error: message, draft: created.status === 0 ? draft : null });
      return { ok: false, quota: created.status === 402 ? readQuotaFailure(created.body) : null, message };
    },
    [locale, patch, projectId, uploadFailedText]
  );

  /** Uploads `targets` (queued or failed chips) with at most `concurrency` in flight. */
  const run = useCallback(
    async (targets: UploadChip[], details: UploaderDetails, concurrency: number): Promise<QueueRunResult> => {
      const pending = targets.filter((chip) => chip.status === 'queued' || (chip.status === 'failed' && isAcceptedMediaType(chip.mimeType)));
      const result: QueueRunResult = { done: 0, failed: 0, quota: null, mediaIds: [], failedIds: [] };
      if (pending.length === 0) return result;
      setRunning(true);
      let next = 0;
      let quotaMessage: string | null = null;
      const worker = async () => {
        while (next < pending.length) {
          const chip = pending[next];
          next += 1;
          if (result.quota) {
            patch(chip.id, { status: 'failed', error: quotaMessage });
            result.failed += 1;
            result.failedIds.push(chip.id);
            continue;
          }
          // Any unexpected error marks the file failed (never a chip stuck in "saving").
          const outcome = await processOne(chip, details).catch(() => {
            patch(chip.id, { status: 'failed', error: uploadFailedText });
            return { ok: false, quota: null, message: uploadFailedText };
          });
          if (outcome.ok) {
            result.done += 1;
            if ('mediaId' in outcome && outcome.mediaId) result.mediaIds.push(outcome.mediaId);
          }
          else {
            result.failed += 1;
            result.failedIds.push(chip.id);
          }
          if (outcome.quota) {
            result.quota = outcome.quota;
            quotaMessage = outcome.message;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, pending.length)) }, worker));
      setRunning(false);
      return result;
    },
    [patch, processOne, uploadFailedText]
  );

  return { chips, running, addFiles, remove, clear, run };
}
