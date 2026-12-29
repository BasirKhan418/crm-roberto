'use client';

import { useRef, useState } from 'react';

import { DownloadIcon, Loader2Icon, PaperclipIcon, PencilIcon, UploadCloudIcon } from 'lucide-react';
import { toast } from 'sonner';

import { fileMimeType, putWithProgress } from '@/components/documents/DocumentUploadPanel';
import { DeleteButton } from '@/components/hr/DeleteButton';
import { HrFormPanel } from '@/components/hr/HrFormPanel';
import { Empty, formatMonth, hrText, Pill, Section, type Locale } from '@/components/hr/shared';
import { Button } from '@/components/ui/button';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { formatFileSize } from '@/lib/documents/format';
import { HR_DOCUMENT_CATEGORIES, type HrRelatedType } from '@/lib/hr/constants';
import type { HrDocumentView } from '@/lib/hr/types';

/** Sends one file to `${base}/upload-url` → storage → `${base}`. Returns true once it is recorded. */
export function UploadButton({ base, extra, label, icon, locale, successMessage, onUploaded, testId, variant = 'outline', compact = false }: { base: string; extra?: Record<string, unknown>; label: string; icon?: 'clip'; locale: Locale; successMessage: string; onUploaded: () => Promise<unknown> | void; testId: string; variant?: 'outline' | 'ghost'; compact?: boolean }) {
  const t = hrText(locale);
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);

  async function send(file: File): Promise<string | null> {
    const mimeType = fileMimeType(file);
    const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>(`${base}/upload-url`, 'POST', { fileName: file.name, mimeType, size: file.size });
    if (!signed.ok) return apiMessageText(locale, signed.message);
    if (!(await putWithProgress(signed.data.item.uploadUrl, file, mimeType, setProgress))) return t('documents.uploadFailed');
    const saved = await sendBusinessRequest(base, 'POST', { storageKey: signed.data.item.storageKey, fileName: file.name, mimeType, ...extra });
    return saved.ok ? null : apiMessageText(locale, saved.message);
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    let sent = 0;
    for (const file of Array.from(files)) {
      setProgress(0);
      const problem = await send(file);
      if (problem) toast.error(`${file.name}: ${problem}`);
      else sent += 1;
    }
    setProgress(null);
    if (inputRef.current) inputRef.current.value = '';
    if (sent > 0) {
      toast.success(successMessage);
      await onUploaded();
    }
  }

  const Icon = progress !== null ? Loader2Icon : icon === 'clip' ? PaperclipIcon : UploadCloudIcon;
  return (
    <>
      <input ref={inputRef} type="file" multiple className="sr-only" tabIndex={-1} aria-label={label} onChange={(event) => void upload(event.target.files)} data-testid={`${testId}-input`} />
      <Button type="button" variant={variant} size={compact ? 'icon' : 'default'} className={compact ? 'size-11 sm:size-8' : 'min-h-11 sm:min-h-9'} aria-label={compact ? label : undefined} title={compact ? label : undefined} disabled={progress !== null} onClick={() => inputRef.current?.click()} data-testid={testId}>
        <Icon className={progress !== null ? 'size-4 animate-spin' : 'size-4'} aria-hidden />
        {compact ? null : progress !== null ? `${t('documents.uploading')} ${progress}%` : label}
      </Button>
    </>
  );
}

const DownloadLink = ({ href, name, label }: { href: string; name: string; label: string }) => (
  <Button asChild size="icon" variant="ghost" className="size-11 sm:size-8">
    <a href={href} aria-label={`${label} ${name}`} title={label}>
      <DownloadIcon className="size-4" aria-hidden />
    </a>
  </Button>
);

/** The files attached to one record (certificate of a qualification, declaration of an accident…). */
export function AttachedFiles({ base, documents, type, recordId, locale }: { base: string; documents: HrDocumentView[]; type: HrRelatedType; recordId: string; locale: Locale }) {
  const t = hrText(locale);
  const files = documents.filter((row) => row.relatedType === type && row.relatedId === recordId);
  if (files.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5 pt-1">
      {files.map((file) => (
        <li key={file._id}>
          <a href={`${base}/${file._id}/download`} className="inline-flex min-h-11 max-w-60 items-center gap-1 rounded-full border px-3 text-xs hover:bg-muted sm:min-h-7" aria-label={`${t('actions.download')} ${file.name}`}>
            <PaperclipIcon className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{file.name}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Private files. `self`: the employee's own page (read, and send a file). */
export function HrDocuments({ base, documents, can, confidential, self = false, locale, onChanged }: { base: string; documents: HrDocumentView[]; can: { edit: boolean; delete: boolean }; confidential: boolean; self?: boolean; locale: Locale; onChanged: () => Promise<unknown> | void }) {
  const t = hrText(locale);
  const [editing, setEditing] = useState<HrDocumentView | null>(null);
  return (
    <Section
      title={t('documents.title')}
      hint={self ? t('self.filesHint') : t('documents.hint')}
      action={self || can.edit ? <UploadButton base={base} label={self ? t('self.sendFile') : t('documents.upload')} locale={locale} successMessage={self ? t('self.fileSent') : t('documents.uploaded')} onUploaded={onChanged} testId="hr-upload" /> : null}
      testId="hr-documents"
    >
      {documents.length === 0 ? (
        <Empty>{t('documents.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-xl border">
          {documents.map((doc) => (
            <li key={doc._id} className="flex items-center gap-2 px-3 py-2 text-sm" data-testid={`hr-document-${doc._id}`}>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate font-medium">{doc.name}</p>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span>{doc.period ? t('payslips.period', { month: formatMonth(locale, doc.period) }) : t(`documentCategories.${doc.category}`)}</span>
                  <span>{formatFileSize(locale, doc.size)}</span>
                  {!self && doc.confidential ? <Pill tone="amber">{t('documents.confidential')}</Pill> : null}
                  {!self && doc.visibleToEmployee ? <Pill tone="blue">{t('documents.visible')}</Pill> : null}
                  {doc.submittedByEmployee && !self ? <Pill>{t('documents.sentByEmployee')}</Pill> : null}
                </div>
              </div>
              <DownloadLink href={`${base}/${doc._id}/download`} name={doc.name} label={t('actions.download')} />
              {!self && can.edit ? (
                <Button type="button" size="icon" variant="ghost" className="size-11 sm:size-8" aria-label={`${t('actions.edit')} ${doc.name}`} title={t('actions.edit')} onClick={() => setEditing(doc)}>
                  <PencilIcon className="size-4" aria-hidden />
                </Button>
              ) : null}
              {!self && can.delete ? <DeleteButton url={`${base}/${doc._id}`} label={`${t('actions.delete')} ${doc.name}`} locale={locale} onDeleted={onChanged} /> : null}
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <HrFormPanel
          open
          onOpenChange={(next) => (next ? undefined : setEditing(null))}
          title={t('documents.editTitle')}
          fields={[
            { name: 'name', label: t('documents.name'), required: true, maxLength: 200, wide: true },
            { name: 'category', label: t('documents.category'), type: 'select', options: HR_DOCUMENT_CATEGORIES.map((value) => ({ value, label: t(`documentCategories.${value}`) })), wide: true },
            ...(confidential ? [{ name: 'confidential', label: t('documents.confidential'), type: 'checkbox' as const, hint: t('documents.confidentialHint') }] : []),
            { name: 'visibleToEmployee', label: t('documents.visible'), type: 'checkbox' },
          ]}
          initial={{ name: editing.name, category: editing.category, confidential: editing.confidential, visibleToEmployee: editing.visibleToEmployee }}
          submit={(values) => sendBusinessRequest(`${base}/${editing._id}`, 'PATCH', values)}
          onSaved={onChanged}
          locale={locale}
          testId="hr-document-form"
        />
      ) : null}
    </Section>
  );
}
