'use client';

import { useState } from 'react';
import useSWR from 'swr';

import { PackageMinusIcon, PackagePlusIcon, TruckIcon } from 'lucide-react';

import { LoadingSlipDialog, type LoadingSlipDirection } from '@/components/loading-slips/LoadingSlipDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { translate } from '@/lib/i18n/messages';
import { quantityWithUnit } from '@/lib/materials/packs';

export type LoadingSlipItem = {
  _id: string;
  number: number;
  direction: LoadingSlipDirection;
  note: string | null;
  createdAt: string;
  createdBy: { _id: string; name: string } | null;
  lines: Array<{ materialId: string; name: string; unit: string; quantity: number; unitInput: 'base' | 'pack'; packCount: number | null }>;
};
type OnSiteRow = { materialId: string; name: string; unit: string; quantity: number };

async function getJson<R>(url: string): Promise<R> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as R;
}

export function useLoadingSlips(projectId: string | null) {
  return useSWR<{ items: LoadingSlipItem[]; onSite: OnSiteRow[] }>(projectId ? `/api/projects/${projectId}/loading-slips` : null, getJson, { revalidateOnFocus: false });
}

const qtyText = (value: number, locale: string) => new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 3 }).format(value);

/** The two big buttons (« Bon de chargement », « Retour au dépôt ») + their dialog. Used on /field and on the project. */
export function LoadingSlipButtons({ projectId, projectLabel, disabled, onSaved, compact }: { projectId: string; projectLabel: string; disabled?: boolean; onSaved?: () => void; compact?: boolean }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `loadingSlips.ui.${key}`);
  const [open, setOpen] = useState<LoadingSlipDirection | null>(null);
  const { data, mutate } = useLoadingSlips(open ? projectId : null);
  const size = compact ? 'min-h-11' : 'min-h-14 w-full whitespace-normal';
  return (
    <>
      <div className={compact ? 'flex flex-wrap gap-2' : 'grid grid-cols-2 gap-2'}>
        <Button type="button" variant="outline" className={size} disabled={disabled} onClick={() => setOpen('out')} data-testid={`loading-slip-open-out-${projectId}`}>
          <PackageMinusIcon className="size-5 shrink-0" aria-hidden />
          {t('openOut')}
        </Button>
        <Button type="button" variant="outline" className={size} disabled={disabled} onClick={() => setOpen('return')} data-testid={`loading-slip-open-return-${projectId}`}>
          <PackagePlusIcon className="size-5 shrink-0" aria-hidden />
          {t('openReturn')}
        </Button>
      </div>
      {open ? (
        <LoadingSlipDialog
          key={`${open}-${data ? 'ready' : 'loading'}`}
          projectId={projectId}
          projectLabel={projectLabel}
          open
          initialDirection={open}
          onSite={data?.onSite ?? []}
          onOpenChange={(next) => {
            if (!next) setOpen(null);
          }}
          onSaved={() => {
            void mutate();
            onSaved?.();
          }}
        />
      ) : null}
    </>
  );
}

/** Project › Matériaux: « Bons de chargement » — what is on site now and the slips (no prices). */
export function LoadingSlipsPanel({ projectId, projectLabel, canRecord, onChanged }: { projectId: string; projectLabel: string; canRecord: boolean; /** Other blocks of the page that show the same quantities. */ onChanged?: () => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `loadingSlips.ui.${key}`, vars);
  const { data, mutate } = useLoadingSlips(projectId);
  const dateText = (iso: string) => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Luxembourg' }).format(new Date(iso));
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="loading-slips-title" data-testid="loading-slips-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="loading-slips-title" className="inline-flex items-center gap-2 text-base font-semibold">
          <TruckIcon className="size-4 text-muted-foreground" aria-hidden />
          {t('panelTitle')}
        </h3>
        {canRecord ? <LoadingSlipButtons projectId={projectId} projectLabel={projectLabel} compact onSaved={() => { void mutate(); onChanged?.(); }} /> : null}
      </div>
      <div>
        <p className="text-sm font-medium">{t('onSiteTitle')}</p>
        {(data?.onSite ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('nothingOnSite')}</p>
        ) : (
          <ul className="mt-1 flex flex-wrap gap-2" data-testid="loading-slips-on-site">
            {data!.onSite.map((row) => (
              <li key={row.materialId} className="rounded-lg border px-2 py-1 text-sm">
                {row.name} · <span className="font-medium tabular-nums">{quantityWithUnit(row.quantity, row.unit, locale === 'fr' ? 'fr' : 'en')}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(data?.items ?? []).length > 0 ? (
        <ul className="divide-y rounded-xl border" data-testid="loading-slips-history">
          {data!.items.map((slip) => (
            <li key={slip._id} className="space-y-1 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t('slipNumber', { number: slip.number })}</span>
                <Badge variant="outline" className={slip.direction === 'out' ? 'border-amber-700 text-amber-800 dark:text-amber-300' : 'border-emerald-700 text-emerald-800 dark:text-emerald-300'}>
                  {t(slip.direction === 'out' ? 'directionOut' : 'directionReturn')}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {dateText(slip.createdAt)}
                  {slip.createdBy ? ` · ${slip.createdBy.name}` : ''}
                </span>
              </div>
              <p className="text-muted-foreground">
                {slip.lines
                  .map((line) => `${line.name} : ${quantityWithUnit(line.quantity, line.unit, locale === 'fr' ? 'fr' : 'en')}${line.unitInput === 'pack' && line.packCount ? ` (${t('packsCount', { count: qtyText(line.packCount, locale) })})` : ''}`)
                  .join(' · ')}
              </p>
              {slip.note ? <p className="text-xs text-muted-foreground">{slip.note}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
