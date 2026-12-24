'use client';

/**
 * Client spec 21 Dec 2026 §4.2: « Si l'entreprise générale impose son propre modèle de décompte » — the GC's PDF
 * template of a situation, filled with free-text zones placed on the page (same zone layer as the tender response,
 * §2.4). The template never changes: « Remplir le modèle » writes the zones on a copy filed with the site documents.
 */
import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';

import { ArrowLeftIcon, CopyIcon, FileTextIcon, Loader2Icon, PaperclipIcon, SaveIcon, WandSparklesIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { ZonePages } from '@/components/tenders/respond/ZonePages';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { uploadDocumentFile } from '@/lib/documents/upload-document-client';
import { isNumericStatementValue } from '@/lib/construction/statement-values';
import { translate } from '@/lib/i18n/messages';
import { computeTenderPricing } from '@/lib/tenders/pricing';
import type { TenderZone } from '@/lib/tenders/zones';
import { cn } from '@/lib/utils';

type View = {
  invoiceId: string;
  projectId: string;
  situation: number | null;
  source: { documentId: string; name: string; fileName: string | null; mimeType: string | null; url: string } | null;
  zones: TenderZone[];
  filled: { documentId: string; name: string; url: string | null; at: string | null } | null;
  inherited: boolean;
  values: Array<{ key: string; label: string; value: string }>;
};

const FREE_TEXT_ONLY = ['free_text'] as const;

/** GET with the server's message kept on failure (« not a situation », « not found »…). */
async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' });
  const payload = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!response.ok || !payload) throw new Error(payload?.message ?? String(response.status));
  return payload;
}
const NO_ROWS = new Map();
const EMPTY_PRICING = computeTenderPricing([], []);

export function StatementTemplateWorkspace({ invoiceId }: { invoiceId: string }) {
  const { locale } = useLocale();
  const lang = locale === 'en' ? 'en' : 'fr';
  const t = useCallback((key: string, vars?: Record<string, string | number>) => translate(lang, `billing.ui.statementTemplate.${key}`, vars), [lang]);
  const zoneT = useCallback((key: string, vars?: Record<string, string | number>) => translate(lang, `tenderResponse.respond.${key}`, vars), [lang]);
  const key = `/api/invoices/${invoiceId}/statement-template`;
  const { data, error, isLoading, mutate } = useSWR<{ item: View }>(key, getJson, { revalidateOnFocus: false });
  const view = data?.item ?? null;

  // Local zones: edited on the page, saved with « Enregistrer » (or before filling).
  const [zones, setZones] = useState<TenderZone[] | null>(null);
  const [appliedView, setAppliedView] = useState<View | null>(null);
  if (view && view !== appliedView) {
    setAppliedView(view);
    setZones(view.zones);
  }
  const dirty = Boolean(view && zones && JSON.stringify(zones) !== JSON.stringify(view.zones));
  const [busy, setBusy] = useState<'upload' | 'save' | 'fill' | null>(null);

  const saveZones = useCallback(async (): Promise<boolean> => {
    if (!zones) return true;
    setBusy('save');
    const result = await sendBusinessRequest<{ item: View }>(key, 'PUT', {
      zones: zones.map((zone) => ({ zoneId: zone.zoneId, kind: 'free_text', page: zone.page, bbox: zone.bbox, fontSize: zone.fontSize, text: zone.valueKey ? null : zone.text, valueKey: zone.valueKey ?? null })),
    });
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(lang, result.message));
      return false;
    }
    await mutate({ item: result.data.item }, { revalidate: false });
    return true;
  }, [zones, key, lang, mutate]);
  useUnsavedChangesGuard({ isDirty: dirty, onSave: saveZones });

  async function upload(file: File | null) {
    if (!file || !view) return;
    if (file.type && file.type !== 'application/pdf') {
      toast.error(t('pdfOnly'));
      return;
    }
    setBusy('upload');
    const uploaded = await uploadDocumentFile({ file, name: t('templateName', { name: file.name.replace(/\.pdf$/i, '') }), projectId: view.projectId });
    if (!uploaded.ok) {
      setBusy(null);
      toast.error(apiMessageText(lang, uploaded.message));
      return;
    }
    const result = await sendBusinessRequest<{ item: View }>(key, 'PUT', { sourceDocumentId: uploaded.id });
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(lang, result.message));
      return;
    }
    await mutate({ item: result.data.item }, { revalidate: false });
    toast.success(t('uploaded'));
  }

  async function fill() {
    if (dirty && !(await saveZones())) return;
    setBusy('fill');
    const result = await sendBusinessRequest<{ item: View }>(`${key}/fill`, 'POST', {});
    setBusy(null);
    if (!result.ok) {
      toast.error(apiMessageText(lang, result.message));
      return;
    }
    await mutate({ item: result.data.item }, { revalidate: false });
    toast.success(t('filledToast'));
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t('copied', { value }));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  const linkedValues = useMemo(() => (view?.values ?? []).map((entry) => ({ ...entry, numeric: isNumericStatementValue(entry.key) })), [view]);
  const filledZones = useMemo(() => (zones ?? []).filter((zone) => (zone.valueKey ? linkedValues.some((entry) => entry.key === zone.valueKey) : zone.text?.trim())).length, [linkedValues, zones]);

  if (isLoading) return <Skeleton className="h-96 w-full rounded-xl" />;
  if (error || !view) return <ErrorMessage message={apiMessageText(lang, (error as { message?: string } | undefined)?.message ?? null)} />;

  const uploadButton = (label: string, variant: 'default' | 'outline') => (
    <label
      className={cn(
        'inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium sm:min-h-9',
        variant === 'default' ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border bg-background hover:bg-muted',
        busy && 'pointer-events-none opacity-60'
      )}
    >
      {busy === 'upload' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <PaperclipIcon className="size-4" aria-hidden />}
      {label}
      <input type="file" accept="application/pdf" className="sr-only" onChange={(event) => { void upload(event.target.files?.[0] ?? null); event.target.value = ''; }} data-testid="statement-template-file" />
    </label>
  );

  return (
    <div className="space-y-4" data-testid="statement-template">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <Link href={`/invoices/${invoiceId}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeftIcon className="size-4" aria-hidden />
            {t('back')}
          </Link>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{t('title', { n: view.situation ?? '' })}</h1>
          <p className="text-sm text-muted-foreground">{t('description')}</p>
        </div>
        {view.source ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            {uploadButton(t('replace'), 'outline')}
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={!dirty || busy !== null} onClick={() => void saveZones()} data-testid="statement-template-save">
              {busy === 'save' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SaveIcon className="size-4" aria-hidden />}
              {t('save')}
            </Button>
            <Button type="button" className="min-h-11 sm:min-h-9" disabled={busy !== null || filledZones === 0} onClick={() => void fill()} data-testid="statement-template-fill">
              {busy === 'fill' ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <WandSparklesIcon className="size-4" aria-hidden />}
              {t('fill')}
            </Button>
          </div>
        ) : null}
      </div>

      {!view.source ? (
        <section className="space-y-3 rounded-xl border border-dashed p-6 text-center" data-testid="statement-template-empty">
          <FileTextIcon className="mx-auto size-8 text-muted-foreground" aria-hidden />
          <p className="font-medium">{t('emptyTitle')}</p>
          <p className="mx-auto max-w-prose text-sm text-muted-foreground">{t('emptyText')}</p>
          <div className="flex justify-center">{uploadButton(t('upload'), 'default')}</div>
        </section>
      ) : (
        <>
        {view.inherited ? (
          <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100" data-testid="statement-template-inherited">
            {t('inherited')}
          </p>
        ) : null}
        <div className="grid min-h-[70vh] gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-h-[60vh] overflow-hidden rounded-xl border">
            <ZonePages
              url={view.source.url}
              kind="pdf"
              zones={zones ?? []}
              onZonesChange={setZones}
              rowsById={NO_ROWS}
              pricing={EMPTY_PRICING}
              itemRows={[]}
              editable={busy === null}
              editZones={busy === null}
              selectedRowId={null}
              onSelectRow={() => undefined}
              onPrice={() => undefined}
              onProduct={() => undefined}
              locale={lang}
              t={zoneT}
              zoneKinds={FREE_TEXT_ONLY}
              linkedValues={linkedValues}
            />
          </div>
          <aside className="space-y-4">
            <section className="space-y-2 rounded-xl border p-3 text-sm">
              <h2 className="font-semibold">{t('howTitle')}</h2>
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                <li>{t('how1')}</li>
                <li>{t('how2')}</li>
                <li>{t('how3')}</li>
              </ol>
              <p className="text-xs text-muted-foreground" data-testid="statement-template-count">{t('zoneCount', { count: filledZones })}</p>
            </section>
            <section className="space-y-2 rounded-xl border p-3 text-sm" aria-labelledby="statement-values-title">
              <h2 id="statement-values-title" className="font-semibold">{t('valuesTitle')}</h2>
              <ul className="divide-y">
                {view.values.map((entry) => (
                  <li key={entry.key} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0">
                      <span className="block text-xs text-muted-foreground">{entry.label}</span>
                      <span className="block font-medium tabular-nums">{entry.value}</span>
                    </span>
                    <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0" aria-label={t('copy', { label: entry.label })} onClick={() => void copy(entry.value)} data-testid={`statement-value-${entry.key}`}>
                      <CopyIcon className="size-4" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
            {view.filled ? (
              <section className="space-y-1 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm dark:border-emerald-800 dark:bg-emerald-950/40" data-testid="statement-template-filled">
                <p className="font-semibold">{t('filledTitle')}</p>
                {view.filled.url ? (
                  <a href={view.filled.url} className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline">
                    <FileTextIcon className="size-4" aria-hidden />
                    {view.filled.name}
                  </a>
                ) : (
                  <span>{view.filled.name}</span>
                )}
                <p className="text-xs text-muted-foreground">{t('filledHint')}</p>
              </section>
            ) : null}
          </aside>
        </div>
        </>
      )}
    </div>
  );
}
