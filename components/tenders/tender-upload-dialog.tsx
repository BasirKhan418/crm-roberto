'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';

import { AlertTriangleIcon, CameraIcon, Loader2Icon, UploadCloudIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { Button } from '@/components/ui/button';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useIsMobile } from '@/hooks/use-mobile';
import { useProjects } from '@/hooks/useProjects';
import { formatDay } from '@/lib/business-center/format';
import { formatFileSize } from '@/lib/documents/format';
import { translate } from '@/lib/i18n/messages';
import { TENDER_ACCEPT_ATTRIBUTE } from '@/lib/tenders/constants';
import { tenderFileMimeType, tenderFileProblem } from '@/lib/tenders/upload';

function putWithProgress(url: string, file: File, contentType: string, onProgress: (percent: number) => void): Promise<boolean> {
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

type Phase = { kind: 'idle' } | { kind: 'uploading'; percent: number } | { kind: 'registering' };
type Duplicate = { _id: string; title: string; createdAt: string };

/** v3 I24: hex SHA-256 of the file (same fingerprint as the server's original.sha256); null when unavailable. */
async function sha256Hex(file: File): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null;
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/** v3 I24: the latest import of the same file by the company, or null (never blocks the upload on error). */
async function findDuplicate(file: File): Promise<Duplicate | null> {
  const hash = await sha256Hex(file);
  if (!hash) return null;
  try {
    const response = await fetch(`/api/tenders/duplicate?sha256=${hash}`, { cache: 'no-store' });
    if (!response.ok) return null;
    const body = (await response.json()) as { item?: Duplicate | null };
    return body.item ?? null;
  } catch {
    return null;
  }
}

/**
 * M04/F1: import a tender. Flow: POST /api/tenders/upload-presign → PUT the file (progress bar) → POST /api/tenders
 * (202, extraction queued) → toast → /tenders/<id>/review. On phones a second button opens the camera.
 */
export function TenderUploadDialog({
  open,
  onOpenChange,
  canViewProjects,
  onUploaded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canViewProjects: boolean;
  onUploaded?: () => Promise<unknown> | void;
}) {
  const router = useRouter();
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenders.ui.${key}`, vars);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const autoTitle = useRef('');
  const { projects } = useProjects({ limit: 100 }, open && canViewProjects);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [clientId, setClientId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null);
  const pickedFile = useRef<File | null>(null);

  function problemText(problem: ReturnType<typeof tenderFileProblem>): string {
    if (problem === 'type') return translate(locale, 'tenders.validation.fileTypeNotAllowed');
    if (problem === 'empty') return t('fileEmpty');
    if (problem === 'size') return t('fileTooLarge');
    return '';
  }

  function pick(next: File | null) {
    setFile(next);
    setDuplicate(null);
    pickedFile.current = next;
    const problem = next ? tenderFileProblem(next) : null;
    if (next && !problem) {
      void findDuplicate(next).then((found) => {
        if (pickedFile.current === next) setDuplicate(found);
      });
    }
    setErrors((current) => ({ ...current, file: problemText(problem) }));
    // A refused file never names the tender; a later file replaces a title that was only filled automatically.
    if (next && !problem && (!title.trim() || title === autoTitle.current)) {
      autoTitle.current = next.name.replace(/\.[^.]+$/, '').slice(0, 200);
      setTitle(autoTitle.current);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const local: Record<string, string> = {};
    if (!file) local.file = t('fileRequired');
    else if (tenderFileProblem(file)) local.file = problemText(tenderFileProblem(file));
    if (!title.trim()) local.title = translate(locale, 'tenders.validation.titleRequired');
    setErrors(local);
    if (!file || Object.values(local).some(Boolean)) return;

    const mimeType = tenderFileMimeType(file);
    setPhase({ kind: 'uploading', percent: 0 });
    const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>('/api/tenders/upload-presign', 'POST', {
      fileName: file.name,
      mimeType,
      sizeBytes: file.size,
    });
    if (!signed.ok) {
      setPhase({ kind: 'idle' });
      const fieldErrors = apiFieldErrors(locale, signed.errors);
      setErrors({ file: fieldErrors.mimeType ?? fieldErrors.sizeBytes ?? fieldErrors.fileName ?? '' });
      toast.error(apiMessageText(locale, signed.message));
      return;
    }
    const uploaded = await putWithProgress(signed.data.item.uploadUrl, file, mimeType, (percent) => setPhase({ kind: 'uploading', percent }));
    if (!uploaded) {
      setPhase({ kind: 'idle' });
      toast.error(t('uploadFailed'));
      return;
    }
    setPhase({ kind: 'registering' });
    const created = await sendBusinessRequest<{ tender: { id: string; status: string }; warning?: string }>('/api/tenders', 'POST', {
      title: title.trim(),
      storageKey: signed.data.item.storageKey,
      fileName: file.name,
      mimeType,
      sizeBytes: file.size,
      clientId: clientId || null,
      projectId: projectId || null,
    });
    if (!created.ok) {
      setPhase({ kind: 'idle' });
      const fieldErrors = apiFieldErrors(locale, created.errors);
      setErrors({ title: fieldErrors.title ?? '', client: fieldErrors.clientId ?? '', project: fieldErrors.projectId ?? '', file: fieldErrors.mimeType ?? fieldErrors.sizeBytes ?? fieldErrors.storageKey ?? '' });
      toast.error(apiMessageText(locale, created.message));
      return;
    }
    if (created.data.warning === 'duplicate_upload' && !duplicate) toast.warning(t('duplicate'));
    toast.success(t('uploaded'));
    await onUploaded?.();
    onOpenChange(false);
    router.push(`/tenders/${created.data.tender.id}/review`);
  }

  const busy = phase.kind !== 'idle';
  const error = (key: string) =>
    errors[key] ? (
      <p className="text-xs text-destructive" role="alert" id={`tender-upload-${key}-error`}>
        {errors[key]}
      </p>
    ) : null;
  const percent = phase.kind === 'uploading' ? phase.percent : 100;
  const progressText = phase.kind === 'registering' ? t('registering') : t('uploading', { percent });

  return (
    <ResponsivePanel open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))} title={t('dialogTitle')} description={t('dialogDescription')} testId="tender-upload-panel">
      <form onSubmit={(event) => void submit(event)} className="space-y-4 pt-2" noValidate>
        <FileDropZone onFiles={(files) => pick(files?.[0] ?? null)} onPick={() => fileRef.current?.click()} disabled={busy} className="p-4" testId="tender-upload-dropzone">
          <UploadCloudIcon className="mx-auto mb-2 size-8 text-muted-foreground" aria-hidden />
          <p>
            {t('dropHere')}{' '}
            <Button type="button" variant="link" className="h-auto min-h-11 p-0 sm:min-h-0" onClick={() => fileRef.current?.click()} disabled={busy}>
              {t('chooseFile')}
            </Button>
          </p>
          <Label htmlFor="tender-upload-input" className="sr-only">
            {t('fileLabel')}
          </Label>
          <input
            ref={fileRef}
            id="tender-upload-input"
            type="file"
            className="sr-only"
            accept={TENDER_ACCEPT_ATTRIBUTE}
            onChange={(event) => pick(event.target.files?.[0] ?? null)}
            aria-describedby="tender-upload-hint"
            aria-invalid={Boolean(errors.file)}
            data-testid="tender-upload-file"
          />
          {isMobile ? (
            <>
              <Button type="button" variant="outline" className="mt-3 min-h-11 w-full" onClick={() => cameraRef.current?.click()} disabled={busy} data-testid="tender-upload-camera">
                <CameraIcon className="size-4" aria-hidden />
                {t('takePhoto')}
              </Button>
              <Label htmlFor="tender-upload-camera-input" className="sr-only">
                {t('takePhoto')}
              </Label>
              <input
                ref={cameraRef}
                id="tender-upload-camera-input"
                type="file"
                className="sr-only"
                accept="image/*"
                capture="environment"
                onChange={(event) => pick(event.target.files?.[0] ?? null)}
              />
            </>
          ) : null}
          <p id="tender-upload-hint" className="mt-2 text-xs text-muted-foreground">
            {t('fileHint')}
          </p>
          {file ? (
            <p className="mt-2 text-sm font-medium break-all" data-testid="tender-upload-selected">
              {t('selectedFile', { name: file.name, size: formatFileSize(locale, file.size) })}
            </p>
          ) : null}
          {error('file')}
        </FileDropZone>

        {duplicate ? (
          <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50/70 p-3 text-sm dark:bg-amber-950/30" role="status" data-testid="tender-upload-duplicate">
            <p className="flex items-start gap-2 text-amber-900 dark:text-amber-100">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('duplicateFound', { title: duplicate.title, date: formatDay(locale, duplicate.createdAt) })}
            </p>
            <Button asChild type="button" size="sm" variant="outline" className="self-start">
              <Link href={`/tenders/${duplicate._id}/review`} onClick={() => onOpenChange(false)} data-testid="tender-upload-duplicate-open">
                {t('duplicateOpen')}
              </Link>
            </Button>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="tender-upload-title">{t('titleLabel')}</Label>
          <Input
            id="tender-upload-title"
            value={title}
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
            aria-invalid={Boolean(errors.title)}
            aria-describedby={errors.title ? 'tender-upload-title-error' : undefined}
            data-testid="tender-upload-title"
          />
          {error('title')}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="tender-upload-client-input">{t('clientLabel')}</Label>
          <ClientPicker inputId="tender-upload-client-input" value={clientId} onChange={setClientId} onClientSelected={() => undefined} inline />
          {error('client')}
        </div>

        {canViewProjects ? (
          <div className="space-y-1.5">
            <Label htmlFor="tender-upload-project">{t('projectLabel')}</Label>
            <select
              id="tender-upload-project"
              className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              data-testid="tender-upload-project"
            >
              <option value="">{t('noProject')}</option>
              {projects.map((project) => (
                <option key={project._id} value={project._id}>
                  {project.number} · {project.name}
                </option>
              ))}
            </select>
            {error('project')}
          </div>
        ) : null}

        {busy ? (
          <div className="space-y-1" aria-live="polite">
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={progressText}>
              <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">{progressText}</p>
          </div>
        ) : null}

        <div className="flex justify-end border-t pt-4">
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={busy} data-testid="tender-upload-submit">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {duplicate ? t('duplicateImportAgain') : t('submit')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
