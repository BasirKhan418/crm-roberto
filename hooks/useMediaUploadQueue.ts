'use client';

import { useCallback, useRef, useState } from 'react';

import { apiMessageText } from '@/hooks/business-query';
import type { TranslationLocale } from '@/lib/i18n/messages';
import { prepareImageForUpload, type PreparedUpload } from '@/lib/media/downscale';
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
  /**
   * Client report 18 Dec 2026 I13: the file actually uploaded (a lighter JPEG made in the browser, or the original),
   * kept for a retry so the photo is prepared once.
   */
  prepared?: PreparedUpload | null;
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
 * shared details. Files run `concurrency` at a time (1 on phones, 2 on desktop).
 * A 402 stops the batch (every remaining file would fail the same way) and is returned for one clear toast.
 *
 * Client report 18 Dec 2026 I13:
 *  - large photos are made lighter in the browser before the upload (lib/media/downscale.ts); a file the browser
 *    cannot decode is sent as it is;
 *  - the chips live in a ref (the state only mirrors it), so `read()` always gives the latest statuses, also right
 *    after an await (a parent form decides to save from them);
 *  - `settle()` waits for every run still in flight (a per-file retry) and gives the media those runs created, so a
 *    save can never overtake an upload that is still running.
 */
export function useMediaUploadQueue(params: { projectId: string; locale: TranslationLocale; notAcceptedText: string; uploadFailedText: string }) {
  const { projectId, locale, notAcceptedText, uploadFailedText } = params;
  const [chips, setChips] = useState<UploadChip[]>([]);
  const [running, setRunning] = useState(false);
  const chipsRef = useRef<UploadChip[]>([]);
  const inFlight = useRef(new Set<Promise<QueueRunResult>>());

  /** The ref is the source of truth (synchronous); the state re-renders the list. */
  const apply = useCallback((update: (current: UploadChip[]) => UploadChip[]) => {
    const next = update(chipsRef.current);
    chipsRef.current = next;
    setChips(next);
  }, []);

  const patch = useCallback(
    (id: string, next: Partial<UploadChip>) => {
      apply((current) => current.map((chip) => (chip.id === id ? { ...chip, ...next } : chip)));
    },
    [apply]
  );

  /**
   * Hands the latest chips (not the render snapshot) to `use`. A callback, not a return value: the React Compiler
   * refuses a memoized function that returns the content of a ref.
   */
  const read = useCallback((use: (latest: UploadChip[]) => void): void => {
    use(chipsRef.current);
  }, []);

  const addFiles = useCallback(
    (files: FileList | File[] | null | undefined) => {
      const list = Array.from(files ?? []);
      if (list.length === 0) return;
      apply((existing) => [
        ...existing,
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
    [apply, notAcceptedText]
  );

  const remove = useCallback((id: string) => apply((existing) => existing.filter((chip) => chip.id !== id || chip.status === 'uploading' || chip.status === 'saving')), [apply]);
  /** Empties the list, except files whose upload is still running (they must not vanish half-way). */
  const clear = useCallback(() => apply((existing) => existing.filter((chip) => chip.status === 'uploading' || chip.status === 'saving')), [apply]);

  /** One file, end to end. */
  const processOne = useCallback(
    async (chip: UploadChip, details: UploaderDetails): Promise<{ ok: boolean; quota: QuotaFailure | null; message: string | null; mediaId?: string | null }> => {
      let draft = canReuseDraft(chip.draft, Date.now()) ? chip.draft : null;
      // Client report 18 Dec 2026 I13: photos are made lighter once, before the first upload attempt.
      let prepared = chip.prepared ?? null;
      if (!prepared) {
        patch(chip.id, { status: 'uploading', progress: 0, error: null });
        prepared = chip.kind === 'photo' ? await prepareImageForUpload(chip.file, chip.mimeType) : { file: chip.file, mimeType: chip.mimeType, changed: false, location: null };
        patch(chip.id, { prepared, ...(prepared.changed ? { name: prepared.file.name || chip.name, sizeBytes: prepared.file.size, mimeType: prepared.mimeType } : {}) });
      }
      const upload = { file: prepared.file, name: prepared.changed ? prepared.file.name || chip.name : chip.name, mimeType: prepared.mimeType, sizeBytes: prepared.file.size };
      if (!draft) {
        patch(chip.id, { status: 'uploading', progress: 0, error: null, draft: null });
        const signed = await postJson(`/api/projects/${projectId}/media/presign`, { fileName: upload.name.slice(0, 200), mimeType: upload.mimeType, sizeBytes: upload.sizeBytes, kind: chip.kind });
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
        const stored = await putWithProgress(item.uploadUrl, upload.file, upload.mimeType, (progress) => patch(chip.id, { progress }));
        if (!stored) {
          patch(chip.id, { status: 'failed', error: uploadFailedText });
          return { ok: false, quota: null, message: uploadFailedText };
        }
        draft = { storageKey: item.storageKey, mediaDraftToken: item.mediaDraftToken, signedAt, uploaded: true };
      }
      patch(chip.id, { status: 'saving', progress: 100, draft });
      const body = buildCreateMediaBody(details, { kind: chip.kind, storageKey: draft.storageKey, mediaDraftToken: draft.mediaDraftToken, capturedAt: captureHint(upload.file, chip.kind, Date.now()), location: prepared.location });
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
  const runNow = useCallback(
    async (targets: UploadChip[], details: UploaderDetails, concurrency: number): Promise<QueueRunResult> => {
      // Latest status of each target: a file another run already took (uploading / saving / done) is not sent twice.
      const latest = new Map(chipsRef.current.map((chip) => [chip.id, chip]));
      const pending = targets
        .map((chip) => latest.get(chip.id))
        .filter((chip): chip is UploadChip => Boolean(chip) && (chip!.status === 'queued' || (chip!.status === 'failed' && isAcceptedMediaType(chip!.mimeType))));
      const result: QueueRunResult = { done: 0, failed: 0, quota: null, mediaIds: [], failedIds: [] };
      if (pending.length === 0) return result;
      // Claimed synchronously (before any await): a second run started in the same tick skips these files.
      for (const chip of pending) patch(chip.id, { status: 'uploading', progress: 0, error: null });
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
      return result;
    },
    [patch, processOne, uploadFailedText]
  );

  const run = useCallback(
    (targets: UploadChip[], details: UploaderDetails, concurrency: number): Promise<QueueRunResult> => {
      setRunning(true);
      const job: Promise<QueueRunResult> = runNow(targets, details, concurrency)
        .catch((): QueueRunResult => ({ done: 0, failed: 0, quota: null, mediaIds: [], failedIds: [] }))
        .finally(() => {
          inFlight.current.delete(job);
          if (inFlight.current.size === 0) setRunning(false);
        });
      inFlight.current.add(job);
      return job;
    },
    [runNow]
  );

  /**
   * Client report 18 Dec 2026 I13: waits for every run still in flight (e.g. a per-file retry started just before the
   * parent form's save) and returns the media ids those runs created.
   */
  const settle = useCallback(async (): Promise<string[]> => {
    const mediaIds: string[] = [];
    while (inFlight.current.size > 0) {
      const results = await Promise.all([...inFlight.current]);
      for (const result of results) mediaIds.push(...result.mediaIds);
    }
    return [...new Set(mediaIds)];
  }, []);

  return { chips, running, addFiles, remove, clear, run, read, settle };
}
