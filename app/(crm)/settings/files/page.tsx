'use client';

import { useMemo, useRef, useState } from 'react';

import useSWR from 'swr';

import { CheckCircle2Icon, FileWarningIcon, Loader2Icon, RefreshCwIcon, UploadCloudIcon } from 'lucide-react';

import { fileMimeType, putWithProgress } from '@/components/documents/DocumentUploadPanel';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useAuthMe } from '@/hooks/useAuthMe';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import { formatFileSize } from '@/lib/documents/format';
import { translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

type MissingFile = { id: string; module: string; record: string | null; fileName: string | null; size: number | null; generated: boolean };
type Outcome = { key: string; name: string; tone: 'good' | 'none' | 'bad'; text: string } | { key: string; name: string; tone: 'ask'; storageKey: string; likely: MissingFile[] };
const FIRST = 30;

/** Settings → Files (client report 29 Dec 2026): what is missing from the storage, and the place to put originals back. */
export default function FilesPage() {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `fileRecovery.${key}`, vars);
  const { user, loading } = useAuthMe();
  const allowed = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'settings', action: 'manage' });
  const { data, error, isValidating, mutate } = useSWR<{ total: number; missing: MissingFile[] }, ApiError>(allowed && !loading ? '/api/settings/files' : null, fetchJson, { revalidateOnFocus: false });
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [over, setOver] = useState(false);
  const [all, setAll] = useState(false);
  const missing = useMemo(() => data?.missing ?? [], [data?.missing]);
  const counts = useMemo(() => {
    const out = new Map<string, number>();
    for (const file of missing) out.set(file.module, (out.get(file.module) ?? 0) + 1);
    return [...out].sort((a, b) => b[1] - a[1]);
  }, [missing]);
  if (!loading && !allowed) return null;

  const add = (outcome: Outcome) => setOutcomes((current) => [outcome, ...current.filter((row) => row.key !== outcome.key)]);
  async function restore(key: string, name: string, storageKey: string, confirmIds?: string[]) {
    const result = await sendBusinessRequest<{ item: { restored: MissingFile[]; likely: MissingFile[] } }>('/api/settings/files/restore', 'POST', { storageKey, fileName: name, ...(confirmIds ? { confirmIds } : {}) });
    if (!result.ok) return add({ key, name, tone: 'bad', text: `${name}: ${apiMessageText(locale, result.message)}` });
    const { restored, likely } = result.data.item;
    if (restored.length) add({ key, name, tone: 'good', text: t('result.restored', { name, count: restored.length }) });
    else if (likely.length) add({ key, name, tone: 'ask', storageKey, likely });
    else add({ key, name, tone: 'none', text: t('result.unknown', { name }) });
  }
  async function send(list: FileList | null) {
    // Copied first: emptying the field below also empties its list of files.
    const files = Array.from(list ?? []);
    if (files.length === 0 || progress) return;
    if (inputRef.current) inputRef.current.value = '';
    for (const [index, file] of files.entries()) {
      setProgress({ done: index, total: files.length });
      const key = `${file.name}-${file.size}-${file.lastModified}`;
      const mimeType = fileMimeType(file);
      const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>('/api/settings/files/upload-url', 'POST', { fileName: file.name, mimeType, size: file.size });
      if (!signed.ok) add({ key, name: file.name, tone: 'bad', text: `${file.name}: ${apiMessageText(locale, signed.message)}` });
      else if (!(await putWithProgress(signed.data.item.uploadUrl, file, mimeType, () => undefined))) add({ key, name: file.name, tone: 'bad', text: t('result.failed', { name: file.name }) });
      else await restore(key, file.name, signed.data.item.storageKey);
    }
    setProgress(null);
    await mutate();
  }
  const place = (file: MissingFile) => [t(`modules.${file.module}`), file.record ? t('page.from', { record: file.record }) : null].filter(Boolean).join(' · ');
  const shown = all ? missing : missing.slice(0, FIRST);

  return (
    <div className="space-y-4" data-testid="settings-files">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{t('page.title')}</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">{t('page.subtitle')}</p>
        </div>
        <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={isValidating} onClick={() => void mutate()}>
          <RefreshCwIcon className={cn('size-4', isValidating && 'animate-spin')} aria-hidden />
          {t('page.refresh')}
        </Button>
      </div>
      {error ? (
        <ErrorMessage message={apiMessageText(locale, error.message)} />
      ) : !data ? (
        <div className="space-y-2" role="status">
          <p className="text-sm text-muted-foreground">{t('page.checking')}</p>
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          <p className={cn('flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium', missing.length ? 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100' : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100')} role="status" data-testid="files-status">
            {missing.length ? <FileWarningIcon className="size-5 shrink-0" aria-hidden /> : <CheckCircle2Icon className="size-5 shrink-0" aria-hidden />}
            {missing.length ? t('page.missingCount', { missing: missing.length, total: data.total }) : t('page.allThere', { count: data.total })}
          </p>
          {missing.length ? (
            <div
              className={cn('space-y-3 rounded-2xl border-2 border-dashed p-6 text-center', over && 'border-primary bg-primary/5')}
              onDragOver={(event) => {
                event.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setOver(false);
                void send(event.dataTransfer.files);
              }}
            >
              <p className="font-medium">{progress ? t('page.working', { done: progress.done + 1, total: progress.total }) : t('page.drop')}</p>
              <p className="mx-auto max-w-xl text-sm text-muted-foreground">{t('page.dropHint')}</p>
              <input ref={inputRef} type="file" multiple className="sr-only" tabIndex={-1} aria-label={t('page.choose')} onChange={(event) => void send(event.target.files)} data-testid="files-input" />
              <Button type="button" className="min-h-11 sm:min-h-9" disabled={progress !== null} onClick={() => inputRef.current?.click()}>
                {progress ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <UploadCloudIcon className="size-4" aria-hidden />}
                {t('page.choose')}
              </Button>
            </div>
          ) : null}
          {outcomes.length ? (
            <ul className="divide-y rounded-xl border bg-background" aria-live="polite" data-testid="files-outcomes">
              {outcomes.map((row) => (
                <li key={row.key} className="space-y-2 px-4 py-3 text-sm">
                  {row.tone === 'ask' ? (
                    <>
                      <p>{t('result.likely', { name: row.name })}</p>
                      <ul className="list-disc pl-5 text-muted-foreground">
                        {row.likely.map((file) => (
                          <li key={file.id}>{[file.fileName, place(file)].filter(Boolean).join(' · ')}</li>
                        ))}
                      </ul>
                      <div className="flex gap-2">
                        <Button type="button" size="sm" className="min-h-11 sm:min-h-8" onClick={() => void restore(row.key, row.name, row.storageKey, row.likely.map((file) => file.id)).then(() => mutate())} data-testid="files-confirm">
                          {t('result.confirm')}
                        </Button>
                        <Button type="button" size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={() => void restore(row.key, row.name, row.storageKey, [])}>
                          {t('result.ignore')}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <p className={cn(row.tone === 'good' && 'text-emerald-800 dark:text-emerald-300', row.tone === 'bad' && 'text-destructive')}>{row.text}</p>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {missing.length ? (
            <section className="space-y-3 rounded-2xl border bg-background p-4" data-testid="files-missing">
              <h2 className="font-semibold">{t('page.missingTitle')}</h2>
              <p className="flex flex-wrap gap-1.5">
                {counts.map(([module, count]) => (
                  <span key={module} className="rounded-full border bg-muted px-2.5 py-0.5 text-xs font-medium">{`${t(`modules.${module}`)} (${count})`}</span>
                ))}
              </p>
              <ul className="divide-y rounded-xl border">
                {shown.map((file) => (
                  <li key={file.id} className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <span className="block font-medium break-all">{file.fileName}</span>
                      <span className="block text-xs text-muted-foreground">{[place(file), file.generated ? t('page.generated') : null].filter(Boolean).join(' · ')}</span>
                    </span>
                    {file.size ? <span className="text-xs text-muted-foreground">{formatFileSize(locale, file.size)}</span> : null}
                  </li>
                ))}
              </ul>
              {!all && missing.length > FIRST ? (
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setAll(true)}>
                  {t('page.showAll', { count: missing.length })}
                </Button>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
