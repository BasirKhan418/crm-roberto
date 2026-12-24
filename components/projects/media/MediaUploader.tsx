'use client';

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch, type Resolver } from 'react-hook-form';

import { CameraIcon, CheckCircle2Icon, FileIcon, ImageIcon, Loader2Icon, RotateCcwIcon, UploadCloudIcon, VideoIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiMessageText } from '@/hooks/business-query';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMediaUploadQueue, type UploadChip } from '@/hooks/useMediaUploadQueue';
import { notifyProjectMediaChanged } from '@/hooks/useProjectMedia';
import { useWorkItems } from '@/hooks/useWorkItems';
import { translate } from '@/lib/i18n/messages';
import { mediaCategoriesFor, PROJECT_MEDIA_COMMENT_MAX, PROJECT_MEDIA_PHASES } from '@/lib/media/constants';
import { usesVehicles } from '@/lib/industry/modules';
import { useAuthMe } from '@/hooks/useAuthMe';
import {
  MEDIA_CAMERA_ACCEPT,
  MEDIA_PICKER_ACCEPT,
  problemCategoriesFor,
  buildCreateMediaBody,
  isAcceptedMediaType,
  normalizeUploaderDetails,
  defaultUploaderDetails,
  quotaNumbers,
  uploadConcurrency,
  uploaderDetailsSchema,
  type UploaderDetails,
} from '@/lib/media/ui-upload';
import { uploadAllPending, type PendingUploadOutcome } from '@/lib/media/pending-uploads';
import { formatBytes } from '@/lib/usage/format';
import { cn } from '@/lib/utils';

export type UploaderMode = 'standard' | 'problem';

/**
 * Client report 17 Dec 2026 I13/R27: lets a parent form (site journal report) upload the files still queued here when
 * it saves, instead of relying on the uploader's own "Send" button.
 */
export type MediaUploaderHandle = {
  /** Files picked but not uploaded yet (queued or failed). */
  pendingCount: () => number;
  /** Uploads every pending file with the details chosen here (phase, category, work item, comment). */
  uploadPending: () => Promise<PendingUploadOutcome>;
};

function ChipIcon({ chip }: { chip: UploadChip }) {
  if (chip.status === 'done') return <CheckCircle2Icon className="size-5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden />;
  if (chip.kind === 'video') return <VideoIcon className="size-5 shrink-0" aria-hidden />;
  if (chip.kind === 'photo') return <ImageIcon className="size-5 shrink-0" aria-hidden />;
  return <FileIcon className="size-5 shrink-0" aria-hidden />;
}

/**
 * M06/F3: media uploader of a project (Photos tab "Add photos", /field "Take photo" and "Report a problem").
 * Files: a picker (photos, videos, PDF, several at once), a separate camera button (capture="environment", M05-D34)
 * and drag & drop on desktop. Shared details: phase (Before / During / After), category, optional work item
 * (searchable), comment. Each file: presign → PUT with progress → POST /media; phones upload one file at a time,
 * desktops two; originals are sent as they are. Without files, a comment alone is saved (kind "comment").
 * Problem mode: defect / incident / unexpected only and the comment is required.
 */
export function MediaUploader({
  projectId,
  mode = 'standard',
  onDone,
  onUploaded,
  ref,
  embedded = false,
  onPendingChange,
  disabled = false,
}: {
  projectId: string;
  mode?: UploaderMode;
  onDone?: () => void;
  /** M07/F1–F2 (additive): ids of the media created by this submit (progress / amendment photos). */
  onUploaded?: (mediaIds: string[]) => void;
  /** Client report 17 Dec 2026 I13/R27: the parent uploads the pending files through this handle. */
  ref?: Ref<MediaUploaderHandle>;
  /** Client report 17 Dec 2026 I13/R27: no own "Send" button, the parent form's save uploads the files. */
  embedded?: boolean;
  /** Client report 17 Dec 2026 I13/R27: number of files still to upload, after each change. */
  onPendingChange?: (count: number) => void;
  /** Client report 18 Dec 2026 I13: the parent is saving: no file can be added, removed or retried meanwhile. */
  disabled?: boolean;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectMedia.ui.uploader.${key}`, vars);
  const isPhone = useIsMobile();
  const pickerRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [workItemQuery, setWorkItemQuery] = useState('');
  const { items: workItems } = useWorkItems(projectId);
  const queue = useMediaUploadQueue({ projectId, locale, notAcceptedText: t('notAccepted'), uploadFailedText: t('uploadFailed') });

  // Garages (automotive requirements §10): the workshop categories (reception, damage, diagnosis, repair, QC…).
  const { user } = useAuthMe();
  const garage = usesVehicles(user);
  const schema = useMemo(() => uploaderDetailsSchema(mode, garage), [mode, garage]);
  const form = useForm<UploaderDetails>({
    resolver: zodResolver(schema) as unknown as Resolver<UploaderDetails>,
    defaultValues: defaultUploaderDetails(mode, garage),
  });
  const { register, handleSubmit, formState, control, reset } = form;
  const phase = useWatch({ control, name: 'phase' });
  const workItemId = useWatch({ control, name: 'workItemId' });
  const commentText = useWatch({ control, name: 'comment' });
  const categories = mode === 'problem' ? problemCategoriesFor(garage) : mediaCategoriesFor({ garage });
  const fieldError = (name: keyof UploaderDetails) => {
    const message = formState.errors[name]?.message;
    return message ? apiMessageText(locale, String(message)) : null;
  };

  const selectableWorkItems = useMemo(() => {
    const query = workItemQuery.trim().toLowerCase();
    return (workItems ?? [])
      .filter((item) => item.kind === 'item')
      .filter((item) => !query || `${item.number ?? ''} ${item.description}`.toLowerCase().includes(query) || item._id === workItemId);
  }, [workItemQuery, workItems, workItemId]);

  const pending = queue.chips.filter((chip) => chip.status !== 'done');
  const busy = queue.running || formState.isSubmitting || disabled;

  // Client report 17 Dec 2026 I13/R27: the parent shows how many files its save will upload.
  const pendingCount = pending.length;
  useEffect(() => {
    onPendingChange?.(pendingCount);
  }, [onPendingChange, pendingCount]);

  /**
   * Client report 17 Dec 2026 I13/R27: uploads every file not uploaded yet with the details chosen in this uploader.
   * Client report 18 Dec 2026 I13: an upload already running (a "Retry" clicked just before "Save") is awaited first,
   * the statuses are read from the queue itself (never a render snapshot), any file still not uploaded afterwards is
   * named and blocks the save, and nothing is removed from the list here: the uploaded files stay shown as done until
   * the report is saved.
   */
  /** Latest chips of the queue (never the render snapshot). */
  function latestChips(): UploadChip[] {
    let latest: UploadChip[] = [];
    queue.read((chips) => {
      latest = chips;
    });
    return latest;
  }

  function uploadPending(): Promise<PendingUploadOutcome> {
    return uploadAllPending<UploadChip>({
      settleInFlight: () => queue.settle(),
      chips: latestChips,
      invalidDetails: () => {
        const parsed = schema.safeParse(form.getValues());
        if (parsed.success) return null;
        void form.trigger();
        return apiMessageText(locale, parsed.error.issues[0]?.message ?? null);
      },
      run: async (targets) => {
        setFilesError(null);
        const parsed = schema.safeParse(form.getValues());
        const details = normalizeUploaderDetails(parsed.success ? parsed.data : form.getValues(), mode, garage);
        const result = await queue.run(targets, details, uploadConcurrency(isPhone));
        if (result.quota) toast.error(t('quotaExceeded', quotaNumbers(result.quota, locale)));
        if (result.done > 0) notifyProjectMediaChanged(projectId);
        return result;
      },
    });
  }

  useImperativeHandle(ref, () => ({ pendingCount: () => latestChips().filter((chip) => chip.status !== 'done').length, uploadPending }));

  function pick(files: FileList | null) {
    setFilesError(null);
    queue.addFiles(files);
  }

  async function finish(done: number, mediaIds: string[] = []) {
    if (mediaIds.length > 0) onUploaded?.(mediaIds);
    notifyProjectMediaChanged(projectId);
    toast.success(mode === 'problem' ? t('problemReported') : t('uploaded', { count: done }));
    queue.clear();
    reset(defaultUploaderDetails(mode, garage));
    setWorkItemQuery('');
    onDone?.();
  }

  const submit = handleSubmit(async (values) => {
    const details = normalizeUploaderDetails(values, mode, garage);
    setFilesError(null);
    if (pending.length === 0) {
      // No file: a comment-only entry (or nothing to do).
      if (!details.comment.trim()) {
        setFilesError(t('nothingSelected'));
        return;
      }
      const body = buildCreateMediaBody(details, null);
      if (!body.ok) {
        setFilesError(apiMessageText(locale, Object.values(body.errors)[0]));
        return;
      }
      const response = await fetch(`/api/projects/${projectId}/media`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body.body) }).catch(() => null);
      const payload = (await response?.json().catch(() => ({}))) as { message?: string; item?: { _id?: string } } | undefined;
      if (!response || response.status !== 201) {
        toast.error(apiMessageText(locale, payload?.message));
        return;
      }
      if (payload?.item?._id) onUploaded?.([payload.item._id]);
      notifyProjectMediaChanged(projectId);
      toast.success(mode === 'problem' ? t('problemReported') : t('commentAdded'));
      reset(defaultUploaderDetails(mode, garage));
      setWorkItemQuery('');
      onDone?.();
      return;
    }
    const result = await queue.run(pending, details, uploadConcurrency(isPhone));
    if (result.quota) {
      const numbers = quotaNumbers(result.quota, locale);
      toast.error(t('quotaExceeded', numbers));
    }
    if (result.failed === 0 && result.done > 0) {
      await finish(result.done, result.mediaIds);
      return;
    }
    if (result.mediaIds.length > 0) onUploaded?.(result.mediaIds);
    if (result.done > 0) notifyProjectMediaChanged(projectId);
    if (!result.quota && result.failed > 0) toast.error(t('someFailed', { count: result.failed }));
    if (result.done === 0 && result.failed === 0) setFilesError(t('nothingSelected'));
  });

  async function retry(chip: UploadChip) {
    const othersDone = queue.chips.every((row) => row.id === chip.id || row.status === 'done');
    await handleSubmit(async (values) => {
      const result = await queue.run([chip], normalizeUploaderDetails(values, mode, garage), 1);
      if (result.quota) toast.error(t('quotaExceeded', quotaNumbers(result.quota, locale)));
      if (result.done > 0) {
        notifyProjectMediaChanged(projectId);
        // Client report 18 Dec 2026 I13: embedded in a form, a retried file stays in the list (done) and its media is
        // handed to the form; the list is never emptied behind the form's back.
        if (othersDone && !embedded) await finish(result.done, result.mediaIds);
        else if (result.mediaIds.length > 0) onUploaded?.(result.mediaIds);
      }
    })();
  }

  const statusText = (chip: UploadChip) => (chip.status === 'uploading' ? t('status.uploading', { percent: chip.progress }) : t(`status.${chip.status}`));
  // Client report 24 Dec 2026 P3-18: « Enregistrer le commentaire » only once there is a comment and no file.
  const submitLabel = mode === 'problem' ? t('submitProblem') : pending.length === 0 && commentText?.trim() ? t('submitComment') : t('submit');

  return (
    <form
      onSubmit={(event) => {
        // Client report 17 Dec 2026 I13/R27: embedded, the parent's save uploads the files (Enter must not send them).
        if (embedded) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        void submit(event);
      }}
      className="space-y-4 pt-2" noValidate data-testid="media-uploader" data-mode={mode}>
      <FileDropZone onFiles={(files) => pick(files)} onPick={() => pickerRef.current?.click()} disabled={busy} className="space-y-3 p-3" testId="media-upload-dropzone">
        <UploadCloudIcon className="mx-auto hidden size-8 text-muted-foreground md:block" aria-hidden />
        <p className="hidden md:block">{t('dropHere')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button type="button" className="min-h-12 w-full" disabled={busy} onClick={() => cameraRef.current?.click()} data-testid="media-upload-camera-button">
            <CameraIcon className="size-5" aria-hidden />
            {t('takePhoto')}
          </Button>
          <Button type="button" variant="outline" className="min-h-12 w-full" disabled={busy} onClick={() => pickerRef.current?.click()} data-testid="media-upload-pick-button">
            <UploadCloudIcon className="size-5" aria-hidden />
            {t('choose')}
          </Button>
        </div>
        {/* Two inputs (M05-D34): the camera one opens the rear camera; the plain picker keeps videos and PDF files. */}
        <input
          ref={cameraRef}
          type="file"
          accept={MEDIA_CAMERA_ACCEPT}
          capture="environment"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            pick(event.target.files);
            event.target.value = '';
          }}
          data-testid="media-upload-camera"
        />
        <input
          ref={pickerRef}
          type="file"
          accept={MEDIA_PICKER_ACCEPT}
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            pick(event.target.files);
            event.target.value = '';
          }}
          data-testid="media-upload-input"
        />
        <p className="text-xs text-muted-foreground">{t('hint')}</p>
      </FileDropZone>

      {queue.chips.length > 0 ? (
        <section aria-labelledby="media-upload-files-title" className="space-y-2">
          <h3 id="media-upload-files-title" className="text-sm font-medium">
            {t('files')}
          </h3>
          <ul className="space-y-2" aria-live="polite">
            {queue.chips.map((chip) => (
              <li key={chip.id} className="rounded-lg border bg-card p-2 text-sm" data-testid="media-upload-chip" data-status={chip.status}>
                <div className="flex items-center gap-2">
                  <ChipIcon chip={chip} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{chip.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatBytes(chip.sizeBytes, locale)} · <span data-testid="media-upload-chip-status">{statusText(chip)}</span>
                    </p>
                  </div>
                  {chip.status === 'failed' && isAcceptedMediaType(chip.mimeType) ? (
                    <Button type="button" variant="outline" size="sm" className="min-h-11 shrink-0 sm:min-h-8" disabled={busy} onClick={() => void retry(chip)} data-testid="media-upload-retry">
                      <RotateCcwIcon className="size-4" aria-hidden />
                      {t('retry')}
                    </Button>
                  ) : null}
                  {chip.status === 'queued' || chip.status === 'failed' ? (
                    <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-8" disabled={busy} onClick={() => queue.remove(chip.id)} aria-label={t('remove', { name: chip.name })} data-testid="media-upload-remove">
                      <XIcon className="size-4" aria-hidden />
                    </Button>
                  ) : chip.status === 'uploading' || chip.status === 'saving' ? (
                    <Loader2Icon className="size-4 shrink-0 animate-spin" aria-hidden />
                  ) : null}
                </div>
                {chip.status === 'uploading' ? (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={chip.progress} aria-label={t('progress', { percent: chip.progress })}>
                    <div className="h-full bg-primary transition-[width]" style={{ width: `${chip.progress}%` }} />
                  </div>
                ) : null}
                {chip.error ? (
                  <p className="mt-1 text-xs text-destructive" role="alert" data-testid="media-upload-chip-error">
                    {chip.error}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {filesError ? (
        <p className="text-sm text-destructive" role="alert" data-testid="media-upload-error">
          {filesError}
        </p>
      ) : null}

      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">{t('phase')}</legend>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1" data-testid="media-upload-phase">
          {PROJECT_MEDIA_PHASES.map((value) => (
            <label
              key={value}
              className={cn(
                'flex min-h-11 cursor-pointer items-center justify-center rounded-md px-2 text-sm font-medium has-focus-visible:ring-3 has-focus-visible:ring-ring/50 sm:min-h-9',
                phase === value ? 'bg-background shadow-sm' : 'text-slate-700 dark:text-slate-300'
              )}
            >
              <input type="radio" value={value} className="sr-only" disabled={busy} {...register('phase')} data-testid={`media-upload-phase-${value}`} />
              {translate(locale, `projectMedia.ui.phases.${value}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-1.5">
        <Label htmlFor={`media-upload-category-${mode}`}>{t('category')}</Label>
        <select
          id={`media-upload-category-${mode}`}
          className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
          disabled={busy}
          aria-invalid={fieldError('category') ? true : undefined}
          {...register('category')}
          data-testid="media-upload-category"
        >
          {categories.map((value) => (
            <option key={value} value={value}>
              {translate(locale, `projectMedia.categories.${value}`)}
            </option>
          ))}
        </select>
        {fieldError('category') ? (
          <p className="text-xs text-destructive" role="alert">
            {fieldError('category')}
          </p>
        ) : null}
      </div>

      {workItems && workItems.some((item) => item.kind === 'item') ? (
        <div className="space-y-1.5">
          <Label htmlFor={`media-upload-workitem-${mode}`}>{t('workItem')}</Label>
          <Input
            type="search"
            aria-label={t('workItemSearch')}
            placeholder={t('workItemSearch')}
            value={workItemQuery}
            disabled={busy}
            onChange={(event) => setWorkItemQuery(event.target.value)}
            className="h-11 sm:h-9"
            data-testid="media-upload-workitem-search"
          />
          <select
            id={`media-upload-workitem-${mode}`}
            className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
            disabled={busy}
            aria-invalid={fieldError('workItemId') ? true : undefined}
            {...register('workItemId')}
            data-testid="media-upload-workitem"
          >
            <option value="">{selectableWorkItems.length === 0 ? t('noWorkItemMatch') : t('noWorkItem')}</option>
            {selectableWorkItems.map((item) => (
              <option key={item._id} value={item._id}>
                {[item.number, item.description].filter(Boolean).join(' · ').slice(0, 120)}
              </option>
            ))}
          </select>
          {fieldError('workItemId') ? (
            <p className="text-xs text-destructive" role="alert">
              {fieldError('workItemId')}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor={`media-upload-comment-${mode}`}>{mode === 'problem' ? t('commentProblem') : t('comment')}</Label>
        <Textarea
          id={`media-upload-comment-${mode}`}
          rows={3}
          maxLength={PROJECT_MEDIA_COMMENT_MAX}
          disabled={busy}
          required={mode === 'problem'}
          aria-invalid={fieldError('comment') ? true : undefined}
          aria-describedby={fieldError('comment') ? `media-upload-comment-${mode}-error` : undefined}
          {...register('comment')}
          data-testid="media-upload-comment"
        />
        {fieldError('comment') ? (
          <p className="text-xs text-destructive" role="alert" id={`media-upload-comment-${mode}-error`}>
            {fieldError('comment')}
          </p>
        ) : null}
      </div>

      {embedded ? null : (
        <div className="flex justify-end border-t pt-4">
          <Button type="submit" className="min-h-12 w-full sm:min-h-9 sm:w-auto" disabled={busy} data-testid="media-upload-submit">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}

/**
 * The uploader in a side sheet (desktop) / bottom drawer (phone). Closing it during an upload does not cancel the
 * files already started: they finish and the lists reload (notifyProjectMediaChanged).
 */
export function MediaUploaderPanel({
  open,
  onOpenChange,
  projectId,
  projectLabel,
  mode = 'standard',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectLabel?: string | null;
  mode?: UploaderMode;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `projectMedia.ui.uploader.${key}`, vars);
  return (
    <ResponsivePanel
      open={open}
      onOpenChange={onOpenChange}
      title={mode === 'problem' ? t('problemTitle') : t('title')}
      description={projectLabel ? t('description', { name: projectLabel }) : undefined}
      testId={mode === 'problem' ? 'media-problem-panel' : 'media-upload-panel'}
    >
      <MediaUploader projectId={projectId} mode={mode} onDone={() => onOpenChange(false)} />
    </ResponsivePanel>
  );
}
