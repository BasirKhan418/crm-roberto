'use client';

import { useState } from 'react';
import useSWR from 'swr';

import { DownloadIcon, FileBadgeIcon, Loader2Icon, Trash2Icon, UploadIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { ADMIN_DOCUMENT_TYPES, guessDocumentMimeType, type AdminDocumentType } from '@/lib/documents/constants';
import { translate } from '@/lib/i18n/messages';
import { daysUntil } from '@/lib/tenders/response';
import { putWithProgress } from '@/lib/tenders/upload-client';
import { cn } from '@/lib/utils';

type Item = { _id: string; name: string; adminType: AdminDocumentType | null; expiresAt: string | null; fileName: string | null; downloadUrl: string | null };

async function getJson<R>(url: string): Promise<R> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as R;
}

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Days left before the expiry (negative once expired), or null without a date. */
export function expiryDaysLeft(expiresAt: string | null, today = todayIso()): number | null {
  return expiresAt ? daysUntil(today, expiresAt) : null;
}

/**
 * Client spec 21 Dec 2026 §2.6: « Documents administratifs » of the company profile — RC and decennial insurance,
 * AED / ACD / CCSS certificates… with their expiry date (red once expired, amber within 30 days; reminded 30 and 7
 * days before). They are attached to a tender answer in one click.
 */
export function CompanyAdminDocuments({ canEdit }: { canEdit: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `companyDocuments.${key}`, vars);
  const { data, isLoading, mutate } = useSWR<{ items: Item[] }>('/api/documents?adminOnly=1&limit=100', getJson, { revalidateOnFocus: false });
  const items = [...(data?.items ?? [])].sort((a, b) => (a.expiresAt ?? '9999').localeCompare(b.expiresAt ?? '9999'));
  const [adminType, setAdminType] = useState<AdminDocumentType>('insurance_rc');
  const [name, setName] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<Item | null>(null);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (!file) {
      setErrors({ file: t('fileRequired') });
      return;
    }
    setBusy(true);
    setErrors({});
    const mimeType = file.type || guessDocumentMimeType(file.name) || 'application/octet-stream';
    const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>('/api/documents/upload-url', 'POST', { fileName: file.name, mimeType, size: file.size, projectId: null });
    if (!signed.ok) {
      setBusy(false);
      const fieldErrors = apiFieldErrors(locale, signed.errors);
      setErrors({ file: fieldErrors.mimeType ?? fieldErrors.size ?? apiMessageText(locale, signed.message) });
      return;
    }
    if (!(await putWithProgress(signed.data.item.uploadUrl, file, mimeType, () => undefined))) {
      setBusy(false);
      setErrors({ file: t('uploadFailed') });
      return;
    }
    const result = await sendBusinessRequest('/api/documents', 'POST', {
      storageKey: signed.data.item.storageKey,
      name: name.trim() || t(`types.${adminType}`),
      category: 'admin',
      adminType,
      expiresAt: expiresAt || null,
      fileName: file.name,
      mimeType,
    });
    setBusy(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('added'));
    setName('');
    setExpiresAt('');
    setFile(null);
    setFileKey((value) => value + 1);
    await mutate();
  }

  async function changeExpiry(item: Item, value: string) {
    const result = await sendBusinessRequest(`/api/documents/${item._id}`, 'PATCH', { expiresAt: value || null });
    if (!result.ok) toast.error(apiMessageText(locale, result.message));
    else {
      toast.success(t('expiryUpdated'));
      await mutate();
    }
  }

  async function remove(item: Item) {
    const result = await sendBusinessRequest(`/api/documents/${item._id}`, 'DELETE');
    setRemoving(null);
    if (!result.ok) toast.error(apiMessageText(locale, result.message));
    else await mutate();
  }

  return (
    <section id="company-documents" className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6" data-testid="profile-company-documents" aria-labelledby="company-documents-title">
      <div>
        <h2 id="company-documents-title" className="flex items-center gap-2 text-base font-semibold">
          <FileBadgeIcon className="size-4" aria-hidden />
          {t('title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('description')}</p>
      </div>

      {isLoading ? <Loader2Icon className="size-4 animate-spin text-muted-foreground" aria-hidden /> : null}
      {!isLoading && items.length === 0 ? <p className="text-sm text-muted-foreground">{t('empty')}</p> : null}
      {items.length ? (
        <ul className="divide-y rounded-xl border">
          {items.map((item) => {
            const days = expiryDaysLeft(item.expiresAt);
            const expired = days !== null && days < 0;
            const soon = days !== null && days >= 0 && days <= 30;
            return (
              <li key={item._id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center" data-testid={`company-document-${item._id}`}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{item.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {item.adminType ? t(`types.${item.adminType}`) : ''}
                    {item.fileName ? ` · ${item.fileName}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-xs font-medium',
                      expired ? 'bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100' : soon ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    )}
                    data-testid={`company-document-expiry-${item._id}`}
                  >
                    {days === null ? t('noExpiry') : expired ? t('expired') : soon ? t('expiresIn', { days }) : t('valid')}
                  </span>
                  <Label htmlFor={`expiry-${item._id}`} className="sr-only">
                    {t('expiresAt')}
                  </Label>
                  <Input
                    id={`expiry-${item._id}`}
                    type="date"
                    className={cn('h-9 w-40', expired && 'border-rose-400')}
                    defaultValue={item.expiresAt ?? ''}
                    disabled={!canEdit}
                    onBlur={(event) => {
                      if ((event.target.value || null) !== item.expiresAt) void changeExpiry(item, event.target.value);
                    }}
                  />
                  {item.downloadUrl ? (
                    <Button asChild variant="ghost" size="icon" className="size-9" aria-label={t('download', { name: item.name })}>
                      <a href={item.downloadUrl}>
                        <DownloadIcon className="size-4" aria-hidden />
                      </a>
                    </Button>
                  ) : null}
                  {canEdit ? (
                    <Button type="button" variant="ghost" size="icon" className="size-9 text-rose-700" aria-label={t('remove', { name: item.name })} onClick={() => setRemoving(item)}>
                      <Trash2Icon className="size-4" aria-hidden />
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {canEdit ? (
        <form className="grid gap-3 rounded-xl border border-dashed p-3 sm:grid-cols-2" onSubmit={(event) => void add(event)} data-testid="company-document-form">
          <div className="space-y-1.5">
            <Label htmlFor="company-document-type">{t('type')}</Label>
            <select id="company-document-type" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={adminType} onChange={(event) => setAdminType(event.target.value as AdminDocumentType)}>
              {ADMIN_DOCUMENT_TYPES.map((value) => (
                <option key={value} value={value}>
                  {t(`types.${value}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="company-document-name">{t('name')}</Label>
            <Input id="company-document-name" value={name} maxLength={200} placeholder={t(`types.${adminType}`)} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="company-document-expiry">{t('expiresAt')}</Label>
            <Input id="company-document-expiry" type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} aria-invalid={Boolean(errors.expiresAt) || undefined} />
            {errors.expiresAt ? <p className="text-xs text-rose-700">{errors.expiresAt}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="company-document-file">{t('file')}</Label>
            <Input key={fileKey} id="company-document-file" type="file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} aria-invalid={Boolean(errors.file) || undefined} />
            {errors.file ? <p className="text-xs text-rose-700">{errors.file}</p> : null}
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy} data-testid="company-document-add">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <UploadIcon className="size-4" aria-hidden />}
              {t('add')}
            </Button>
          </div>
        </form>
      ) : null}

      <AlertDialog open={removing !== null} onOpenChange={(open) => (!open ? setRemoving(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('removeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{removing ? t('removeBody', { name: removing.name }) : ''}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                if (removing) void remove(removing);
              }}
            >
              {t('removeConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
