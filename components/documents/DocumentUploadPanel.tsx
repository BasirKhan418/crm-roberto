'use client';

import { useRef, useState, type FormEvent } from 'react';

import { CameraIcon, Loader2Icon, UploadCloudIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useDocumentCategories } from '@/hooks/useDocumentCategories';
import { guessDocumentMimeType } from '@/lib/documents/constants';
import { formatFileSize } from '@/lib/documents/format';
import { translate } from '@/lib/i18n/messages';

import { DocumentCategorySelect } from './DocumentCategoryTabs';

/** Browsers do not report a type for DWG/DXF and some Office files: fall back to the extension. */
export function fileMimeType(file: File): string {
  return (file.type || guessDocumentMimeType(file.name) || 'application/octet-stream').toLowerCase();
}

/** PUT to the presigned URL with upload progress (fetch has no upload progress). */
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

/**
 * M03/F5: upload a new document (name, category, project) or a new version of an existing one (note).
 * Flow: POST /api/documents/upload-url → PUT the file (progress bar) → POST /api/documents or /versions.
 */
export function DocumentUploadPanel({
  open,
  onOpenChange,
  documentId = null,
  documentName = null,
  projectId = null,
  supplierId = null,
  projects,
  onUploaded,
  categoryId: initialCategoryId = '',
}: {
  /** Client spec 21 Dec 2026 §3.7: category pre-selected (the open tab). */
  categoryId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Set for "Upload a new version". */
  documentId?: string | null;
  documentName?: string | null;
  /** Fixed project (project tab). */
  projectId?: string | null;
  /** Document of a supplier (supplier profile). */
  supplierId?: string | null;
  projects: Array<{ _id: string; number: string; name: string }> | null;
  onUploaded: () => Promise<unknown> | void;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `documents.ui.${key}`, vars);
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [project, setProject] = useState<string>(projectId ?? '');
  // Client spec 21 Dec 2026 §3.7: the category of the document's area (site when a project is chosen, else company).
  const categoryScope = (projectId || project) ? 'project' : 'company';
  const { categories } = useDocumentCategories(categoryScope, null, open && !documentId);
  const [categoryChoice, setCategoryChoice] = useState<{ scope: string; id: string }>({ scope: categoryScope, id: initialCategoryId });
  const categoryId = categoryChoice.scope === categoryScope ? categoryChoice.id : '';
  const scanRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const isVersion = Boolean(documentId);

  function pick(next: File | null) {
    setFile(next);
    if (next && !isVersion && !name.trim()) setName(next.name.replace(/\.[^.]+$/, '').slice(0, 200));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const local: Record<string, string> = {};
    if (!file) local.file = t('fileRequired');
    if (!isVersion && !name.trim()) local.name = translate(locale, 'documents.validation.nameRequired');
    setErrors(local);
    if (!file || Object.keys(local).length > 0) return;
    const mimeType = fileMimeType(file);
    setProgress(0);
    const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>('/api/documents/upload-url', 'POST', {
      fileName: file.name,
      mimeType,
      size: file.size,
      projectId: isVersion ? null : project || null,
    });
    if (!signed.ok) {
      setProgress(null);
      const fieldErrors = apiFieldErrors(locale, signed.errors);
      setErrors({ file: fieldErrors.mimeType ?? fieldErrors.size ?? fieldErrors.fileName ?? '', project: fieldErrors.projectId ?? '' });
      toast.error(apiMessageText(locale, signed.message));
      return;
    }
    const uploaded = await putWithProgress(signed.data.item.uploadUrl, file, mimeType, setProgress);
    if (!uploaded) {
      setProgress(null);
      toast.error(t('uploadFailed'));
      return;
    }
    const result = isVersion
      ? await sendBusinessRequest<{ item: { currentVersion: number } }>(`/api/documents/${documentId}/versions`, 'POST', {
          storageKey: signed.data.item.storageKey,
          fileName: file.name,
          mimeType,
          note,
        })
      : await sendBusinessRequest<{ item: { currentVersion: number } }>('/api/documents', 'POST', {
          storageKey: signed.data.item.storageKey,
          name: name.trim(),
          categoryId: categoryId || null,
          projectId: project || null,
          supplierId,
          fileName: file.name,
          mimeType,
          note,
        });
    setProgress(null);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(isVersion ? t('versionUploaded', { version: result.data.item.currentVersion }) : t('uploaded'));
    await onUploaded();
    onOpenChange(false);
  }

  const busy = progress !== null;
  const error = (key: string) =>
    errors[key] ? (
      <p className="text-xs text-destructive" role="alert" id={`doc-upload-${key}-error`}>
        {errors[key]}
      </p>
    ) : null;

  return (
    <ResponsivePanel open={open} onOpenChange={onOpenChange} title={isVersion ? t('newVersionTitle') : t('uploadTitle')} description={documentName ?? undefined} testId="doc-upload-panel">
      <form onSubmit={(event) => void submit(event)} className="space-y-4 pt-2" noValidate>
        <FileDropZone onFiles={(files) => pick(files?.[0] ?? null)} onPick={() => inputRef.current?.click()} disabled={busy} className="p-4" testId="doc-upload-dropzone">
          <UploadCloudIcon className="mx-auto mb-2 size-8 text-muted-foreground" aria-hidden />
          <p>
            {t('dropHere')}{' '}
            <Button type="button" variant="link" className="h-auto min-h-11 p-0 sm:min-h-0" onClick={() => inputRef.current?.click()}>
              {t('chooseFile')}
            </Button>
          </p>
          <Label htmlFor="doc-upload-input" className="sr-only">
            {t('fileLabel')}
          </Label>
          <input
            ref={inputRef}
            id="doc-upload-input"
            type="file"
            className="sr-only"
            accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.txt,.csv,.zip,.dwg,.dxf"
            onChange={(event) => pick(event.target.files?.[0] ?? null)}
            aria-describedby="doc-upload-hint"
            data-testid="doc-upload-input"
          />
          <p id="doc-upload-hint" className="mt-1 text-xs text-muted-foreground">
            {t('fileHint')}
          </p>
          {/* Client spec 21 Dec 2026 §3.7: « au scan » — a photo of the paper document from the phone camera. */}
          <Button type="button" variant="outline" size="sm" className="mt-2 min-h-11 sm:min-h-8" disabled={busy} onClick={() => scanRef.current?.click()} data-testid="doc-upload-scan">
            <CameraIcon className="size-4" aria-hidden />
            {translate(locale, 'documentCategories.ui.scan')}
          </Button>
          <input ref={scanRef} type="file" className="sr-only" accept="image/*" capture="environment" tabIndex={-1} aria-hidden onChange={(event) => pick(event.target.files?.[0] ?? null)} />
          {file ? (
            <p className="mt-2 text-sm font-medium break-all" data-testid="doc-upload-selected">
              {t('selectedFile', { name: file.name, size: formatFileSize(locale, file.size) })}
            </p>
          ) : null}
          {error('file')}
        </FileDropZone>

        {!isVersion ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="doc-upload-name">{t('name')}</Label>
              <Input id="doc-upload-name" value={name} maxLength={200} onChange={(event) => setName(event.target.value)} aria-invalid={Boolean(errors.name)} data-testid="doc-upload-name" />
              {error('name')}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="doc-upload-category">{translate(locale, 'documentCategories.ui.category')}</Label>
                <DocumentCategorySelect id="doc-upload-category" categories={categories} value={categoryId} onChange={(id) => setCategoryChoice({ scope: categoryScope, id })} testId="doc-upload-category" />
              </div>
              {projects && !projectId ? (
                <div className="space-y-1.5">
                  <Label htmlFor="doc-upload-project">{t('project')}</Label>
                  <select id="doc-upload-project" className="h-11 w-full rounded-md border bg-background px-2 text-sm sm:h-9" value={project} onChange={(event) => setProject(event.target.value)} data-testid="doc-upload-project">
                    <option value="">{t('noProject')}</option>
                    {projects.map((row) => (
                      <option key={row._id} value={row._id}>
                        {row.number} · {row.name}
                      </option>
                    ))}
                  </select>
                  {error('project')}
                </div>
              ) : null}
            </div>
          </>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="doc-upload-note">{t('note')}</Label>
          <Textarea id="doc-upload-note" rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} data-testid="doc-upload-note" />
        </div>

        {busy ? (
          <div className="space-y-1" aria-live="polite">
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress ?? 0} aria-label={t('uploading', { percent: progress ?? 0 })}>
              <div className="h-full bg-primary transition-[width]" style={{ width: `${progress ?? 0}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">{t('uploading', { percent: progress ?? 0 })}</p>
          </div>
        ) : null}

        <div className="flex justify-end border-t pt-4">
          <Button type="submit" className="min-h-11 sm:min-h-9" disabled={busy} data-testid="doc-upload-submit">
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {t('submit')}
          </Button>
        </div>
      </form>
    </ResponsivePanel>
  );
}
