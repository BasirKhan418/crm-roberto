'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';

import { AlertTriangleIcon, CameraIcon, Loader2Icon, PaperclipIcon, PlusIcon, UploadCloudIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { useLocale } from '@/components/providers/locale-provider';
import { QuickClientDialog } from '@/components/clients/QuickClientDialog';
import { EmailChipsInput } from '@/components/invoices/EmailChipsInput';
import { useNavigationGuard } from '@/components/navigation/NavigationGuardProvider';
import ClientPicker from '@/components/quotes/ClientPicker';
import { EMPTY_SENDER, SenderFields, senderInput, type SenderValue } from '@/components/tenders/SenderFields';
import { Button } from '@/components/ui/button';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { attachmentMimeType, putWithProgress } from '@/lib/tenders/upload-client';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useIsMobile } from '@/hooks/use-mobile';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { openProjects, useProjects } from '@/hooks/useProjects';
import { formatDay } from '@/lib/business-center/format';
import { formatFileSize } from '@/lib/documents/format';
import { translate } from '@/lib/i18n/messages';
import { TENDER_ACCEPT_ATTRIBUTE } from '@/lib/tenders/constants';
import { TENDER_ATTACHMENT_MAX_BYTES } from '@/lib/tenders/response';
import { tenderFileMimeType, tenderFileProblem } from '@/lib/tenders/upload';


type Phase = { kind: 'idle' } | { kind: 'uploading'; percent: number } | { kind: 'registering' };

/** Client spec 21 Dec 2026 §2.2: an attachment uploaded as soon as it is picked. */
type PendingAttachment = { localId: string; fileName: string; mimeType: string; sizeBytes: number; storageKey: string | null; state: 'uploading' | 'done' | 'failed' };

/** §2.2: the information typed at import (nothing is read from the e-mail). */
type ImportInfo = {
  ccEmails: string[];
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  projectReference: string;
  siteLocation: string;
  lot: string;
  submissionDeadline: string;
  plannedStartDate: string;
};
const EMPTY_INFO: ImportInfo = { ccEmails: [], contactName: '', contactEmail: '', contactPhone: '', projectReference: '', siteLocation: '', lot: '', submissionDeadline: '', plannedStartDate: '' };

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
  const { projects: allProjects } = useProjects({ limit: 100 }, open && canViewProjects);
  const projects = openProjects(allProjects);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [clientId, setClientId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null);
  const pickedFile = useRef<File | null>(null);
  const attachmentsRef = useRef<HTMLInputElement>(null);
  const [info, setInfo] = useState<ImportInfo>(EMPTY_INFO);
  const [sender, setSender] = useState<SenderValue>(EMPTY_SENDER);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [quickClientOpen, setQuickClientOpen] = useState(false);
  const [clientRefresh, setClientRefresh] = useState(0);
  const ti = (key: string, vars?: Record<string, string | number>) => translate(locale, `tenderResponse.import.${key}`, vars);
  const setField = <K extends keyof ImportInfo>(key: K, value: ImportInfo[K]) => setInfo((current) => ({ ...current, [key]: value }));

  // Client spec 21 Dec 2026 §1.1 (G1): closing the panel with something typed asks first.
  const dirty = open && (Boolean(file) || Boolean(clientId) || Boolean(projectId) || attachments.length > 0 || JSON.stringify(info) !== JSON.stringify(EMPTY_INFO) || JSON.stringify(sender) !== JSON.stringify(EMPTY_SENDER));
  const leaveGuard = useUnsavedChangesGuard({ isDirty: dirty && phase.kind === 'idle', enabled: open });
  const navigationGuard = useNavigationGuard();

  function resetForm() {
    setFile(null);
    pickedFile.current = null;
    setTitle('');
    autoTitle.current = '';
    setClientId('');
    setProjectId('');
    setErrors({});
    setDuplicate(null);
    setInfo(EMPTY_INFO);
    setSender(EMPTY_SENDER);
    setAttachments([]);
  }

  function requestClose() {
    if (!dirty) {
      onOpenChange(false);
      return;
    }
    navigationGuard.requestLeave(() => {
      resetForm();
      onOpenChange(false);
    });
  }

  async function uploadAttachment(picked: File) {
    const localId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const mimeType = attachmentMimeType(picked);
    const entry: PendingAttachment = { localId, fileName: picked.name, mimeType, sizeBytes: picked.size, storageKey: null, state: 'uploading' };
    if (picked.size === 0 || picked.size > TENDER_ATTACHMENT_MAX_BYTES) {
      setAttachments((current) => [...current, { ...entry, state: 'failed' }]);
      toast.error(ti('attachmentFailed', { name: picked.name }));
      return;
    }
    setAttachments((current) => [...current, entry]);
    const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>('/api/tenders/upload-presign', 'POST', {
      purpose: 'attachment',
      fileName: picked.name,
      mimeType,
      sizeBytes: picked.size,
    });
    const uploaded = signed.ok ? await putWithProgress(signed.data.item.uploadUrl, picked, mimeType, () => undefined) : false;
    setAttachments((current) =>
      current.map((item) => (item.localId === localId ? { ...item, storageKey: signed.ok && uploaded ? signed.data.item.storageKey : null, state: signed.ok && uploaded ? 'done' : 'failed' } : item))
    );
    if (!signed.ok || !uploaded) toast.error(ti('attachmentFailed', { name: picked.name }));
  }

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
    const emailOk = (value: string) => !value.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
    if (!emailOk(sender.email)) local.senderEmail = translate(locale, 'tenderResponse.validation.invalidEmail');
    if (!emailOk(info.contactEmail)) local.contactEmail = translate(locale, 'tenderResponse.validation.invalidEmail');
    setErrors(local);
    if (attachments.some((item) => item.state === 'uploading')) return;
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
      // Client spec 21 Dec 2026 §2.2.
      response: {
        ...senderInput(sender),
        ccEmails: info.ccEmails,
        contact: { name: info.contactName.trim() || null, email: info.contactEmail.trim() || null, phone: info.contactPhone.trim() || null },
        projectReference: info.projectReference.trim() || null,
        siteLocation: info.siteLocation.trim() || null,
        lot: info.lot.trim() || null,
        submissionDeadline: info.submissionDeadline || null,
        plannedStartDate: info.plannedStartDate || null,
      },
      attachments: attachments
        .filter((item) => item.state === 'done' && item.storageKey)
        .map((item) => ({ storageKey: item.storageKey, fileName: item.fileName, mimeType: item.mimeType, sizeBytes: item.sizeBytes, kind: 'plan' })),
    });
    if (!created.ok) {
      setPhase({ kind: 'idle' });
      const fieldErrors = apiFieldErrors(locale, created.errors);
      setErrors({
        title: fieldErrors.title ?? '',
        client: fieldErrors.clientId ?? '',
        project: fieldErrors.projectId ?? '',
        file: fieldErrors.mimeType ?? fieldErrors.sizeBytes ?? fieldErrors.storageKey ?? '',
        senderEmail: fieldErrors['response.senderEmail'] ?? '',
        contactEmail: fieldErrors['response.contact.email'] ?? '',
        attachments: Object.entries(fieldErrors).find(([key]) => key.startsWith('attachments'))?.[1] ?? '',
      });
      toast.error(apiMessageText(locale, created.message));
      return;
    }
    if (created.data.warning === 'duplicate_upload' && !duplicate) toast.warning(t('duplicate'));
    toast.success(t('uploaded'));
    await onUploaded?.();
    leaveGuard.allowLeave();
    resetForm();
    onOpenChange(false);
    router.push(`/tenders/${created.data.tender.id}/review`);
  }

  const busy = phase.kind !== 'idle';
  const attachmentsUploading = attachments.some((item) => item.state === 'uploading');
  const error = (key: string) =>
    errors[key] ? (
      <p className="text-xs text-destructive" role="alert" id={`tender-upload-${key}-error`}>
        {errors[key]}
      </p>
    ) : null;
  const percent = phase.kind === 'uploading' ? phase.percent : 100;
  const progressText = phase.kind === 'registering' ? t('registering') : t('uploading', { percent });

  return (
    <>
      <ResponsivePanel open={open} onOpenChange={(next) => (busy ? undefined : next ? onOpenChange(true) : requestClose())} title={t('dialogTitle')} description={t('dialogDescription')} testId="tender-upload-panel">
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

          <fieldset className="space-y-3 rounded-lg border p-3" data-testid="tender-upload-sender-block">
            <legend className="px-1 text-sm font-medium">{translate(locale, 'tenderResponse.sender.title')}</legend>
            <p className="text-xs text-muted-foreground">{translate(locale, 'tenderResponse.sender.hint')}</p>
            <SenderFields value={sender} onChange={setSender} emailError={errors.senderEmail} disabled={busy} onContactCreated={() => setClientRefresh((value) => value + 1)} />
          </fieldset>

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
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <ClientPicker inputId="tender-upload-client-input" value={clientId} onChange={setClientId} onClientSelected={() => undefined} inline refreshKey={clientRefresh} />
              </div>
              <Button type="button" variant="outline" className="min-h-11 shrink-0 sm:min-h-9" onClick={() => setQuickClientOpen(true)} disabled={busy} data-testid="tender-upload-new-client">
                <PlusIcon className="size-4" aria-hidden />
                {ti('newClient')}
              </Button>
            </div>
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


          <fieldset className="space-y-3 rounded-lg border p-3" data-testid="tender-upload-info">
            <legend className="px-1 text-sm font-medium">{ti('section')}</legend>
            <p className="text-xs text-muted-foreground">{ti('sectionHint')}</p>
            <EmailChipsInput id="tender-upload-cc" label={ti('ccEmails')} hint={ti('ccHint')} value={info.ccEmails} onChange={(next) => setField('ccEmails', next)} locale={locale} disabled={busy} testId="tender-upload-cc" />
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="tender-upload-contact-name">{ti('contactName')}</Label>
                <Input id="tender-upload-contact-name" autoComplete="off" className="min-h-11 sm:min-h-9" value={info.contactName} maxLength={120} onChange={(event) => setField('contactName', event.target.value)} data-testid="tender-upload-contact-name" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tender-upload-contact-email">{ti('contactEmail')}</Label>
                <Input id="tender-upload-contact-email" type="email" inputMode="email" autoComplete="off" className="min-h-11 sm:min-h-9" value={info.contactEmail} maxLength={254} onChange={(event) => setField('contactEmail', event.target.value)} aria-invalid={Boolean(errors.contactEmail)} aria-describedby={errors.contactEmail ? 'tender-upload-contactEmail-error' : undefined} data-testid="tender-upload-contact-email" />
                {error('contactEmail')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tender-upload-contact-phone">{ti('contactPhone')}</Label>
                <Input id="tender-upload-contact-phone" type="tel" autoComplete="off" className="min-h-11 sm:min-h-9" value={info.contactPhone} maxLength={40} onChange={(event) => setField('contactPhone', event.target.value)} data-testid="tender-upload-contact-phone" />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="tender-upload-reference">{ti('projectReference')}</Label>
                <Input id="tender-upload-reference" className="min-h-11 sm:min-h-9" value={info.projectReference} maxLength={120} onChange={(event) => setField('projectReference', event.target.value)} data-testid="tender-upload-reference" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tender-upload-location">{ti('siteLocation')}</Label>
                <Input id="tender-upload-location" className="min-h-11 sm:min-h-9" value={info.siteLocation} maxLength={200} onChange={(event) => setField('siteLocation', event.target.value)} data-testid="tender-upload-location" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tender-upload-lot">{ti('lot')}</Label>
                <Input id="tender-upload-lot" className="min-h-11 sm:min-h-9" value={info.lot} maxLength={120} onChange={(event) => setField('lot', event.target.value)} data-testid="tender-upload-lot" />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="tender-upload-deadline">{ti('submissionDeadline')}</Label>
                <Input id="tender-upload-deadline" type="date" className="min-h-11 sm:min-h-9" value={info.submissionDeadline} onChange={(event) => setField('submissionDeadline', event.target.value)} aria-describedby="tender-upload-deadline-hint" data-testid="tender-upload-deadline" />
                <p id="tender-upload-deadline-hint" className="text-xs text-muted-foreground">
                  {ti('submissionDeadlineHint')}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tender-upload-start">{ti('plannedStartDate')}</Label>
                <Input id="tender-upload-start" type="date" className="min-h-11 sm:min-h-9" value={info.plannedStartDate} onChange={(event) => setField('plannedStartDate', event.target.value)} data-testid="tender-upload-start" />
              </div>
            </div>
            <div className="space-y-1.5" data-testid="tender-upload-attachments">
              <p className="text-sm font-medium">{ti('attachments')}</p>
              <p id="tender-upload-attachments-hint" className="text-xs text-muted-foreground">
                {ti('attachmentsHint')}
              </p>
              {attachments.length > 0 ? (
                <ul className="space-y-1">
                  {attachments.map((item) => (
                    <li key={item.localId} className="flex items-center gap-2 rounded-md border px-2 py-1 text-sm" data-testid="tender-upload-attachment">
                      {item.state === 'uploading' ? <Loader2Icon className="size-4 shrink-0 animate-spin" aria-hidden /> : <PaperclipIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                      <span className={item.state === 'failed' ? 'min-w-0 flex-1 truncate text-destructive line-through' : 'min-w-0 flex-1 truncate'}>{item.fileName}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(locale, item.sizeBytes)}</span>
                      <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-8" aria-label={ti('removeAttachment', { name: item.fileName })} onClick={() => setAttachments((current) => current.filter((entry) => entry.localId !== item.localId))}>
                        <XIcon className="size-4" aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => attachmentsRef.current?.click()} disabled={busy} data-testid="tender-upload-attachments-add">
                <PaperclipIcon className="size-4" aria-hidden />
                {ti('addAttachments')}
              </Button>
              <Label htmlFor="tender-upload-attachments-input" className="sr-only">
                {ti('attachments')}
              </Label>
              <input
                ref={attachmentsRef}
                id="tender-upload-attachments-input"
                type="file"
                multiple
                className="sr-only"
                aria-describedby="tender-upload-attachments-hint"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  for (const picked of files) void uploadAttachment(picked);
                }}
                data-testid="tender-upload-attachments-input"
              />
              {error('attachments')}
            </div>
          </fieldset>

          {busy ? (
            <div className="space-y-1" aria-live="polite">
              <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={progressText}>
                <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">{progressText}</p>
            </div>
          ) : null}

          <div className="flex justify-end border-t pt-4">
            <Button type="submit" className="min-h-11 sm:min-h-9" disabled={busy || attachmentsUploading} data-testid="tender-upload-submit">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {duplicate ? t('duplicateImportAgain') : t('submit')}
            </Button>
          </div>
        </form>
      </ResponsivePanel>
      <QuickClientDialog
        open={quickClientOpen}
        onOpenChange={setQuickClientOpen}
        defaultEmail={sender.email || null}
        onCreated={(client) => {
          setClientRefresh((value) => value + 1);
          setClientId(client._id);
        }}
      />
    </>
  );
}
