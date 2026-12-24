'use client';

import { ClipboardCheckIcon } from 'lucide-react';
import useSWR from 'swr';

import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fetchJson } from '@/hooks/useCustomFields';
import { translate } from '@/lib/i18n/messages';
import { formatPackBreakdown, quantityWithUnit } from '@/lib/materials/packs';
import { cn } from '@/lib/utils';

type CheckRow = {
  materialId: string;
  name: string;
  unit: string;
  packaging: { label: string; contentQty: number } | null;
  planned: number;
  plannedByHand: number;
  ordered: number;
  delivered: number;
  fromDepot: number;
  onSite: number;
  installed: number | null;
  gaps: { toOrder: number; notDelivered: number; installedOverDelivered: number };
};

/**
 * Client spec 21 Dec 2026 §5.6 « Contrôle matériel »: per article of the site, planned in the quote / ordered /
 * delivered / installed (progress), the gaps in red with their reason in words (never colour only).
 * GET /api/projects/[id]/material-check — quantities only.
 */
export function MaterialCheckPanel({ projectId }: { projectId: string }) {
  const { locale } = useLocale();
  const lang = locale === 'fr' ? 'fr' : 'en';
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.materialCheck.${key}`, vars);
  const { data, isLoading, error } = useSWR<{ items: CheckRow[] }>(`/api/projects/${projectId}/material-check`, fetchJson, { revalidateOnFocus: false });
  const rows = data?.items ?? [];
  // Nothing planned / ordered reads « – », not « 0 tube · 0 palette + 0 tube ».
  const qty = (row: CheckRow, value: number) => (value === 0 ? '–' : row.packaging ? formatPackBreakdown(value, row.unit, row.packaging, lang) : quantityWithUnit(value, row.unit, lang));

  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="material-check-title" data-testid="material-check">
      <div>
        <h3 id="material-check-title" className="flex items-center gap-2 text-base font-semibold">
          <ClipboardCheckIcon className="size-4" aria-hidden />
          {t('title')}
        </h3>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      {isLoading ? (
        <Skeleton className="h-24 w-full rounded-xl" />
      ) : error ? (
        <p className="text-sm text-red-700 dark:text-red-300">{t('loadFailed')}</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="material-check-empty">
          {t('empty')}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <Table scrollLabel={t('title')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('colMaterial')}</TableHead>
                <TableHead className="text-right">{t('colPlanned')}</TableHead>
                <TableHead className="text-right">{t('colOrdered')}</TableHead>
                <TableHead className="text-right">{t('colDelivered')}</TableHead>
                <TableHead className="text-right">{t('colOnSite')}</TableHead>
                <TableHead className="text-right">{t('colInstalled')}</TableHead>
                <TableHead>{t('colGaps')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const gaps = [
                  row.gaps.toOrder > 0 ? t('gapToOrder', { quantity: quantityWithUnit(row.gaps.toOrder, row.unit, lang) }) : null,
                  row.gaps.notDelivered > 0 ? t('gapNotDelivered', { quantity: quantityWithUnit(row.gaps.notDelivered, row.unit, lang) }) : null,
                  row.gaps.installedOverDelivered > 0 ? t('gapInstalledOver', { quantity: quantityWithUnit(row.gaps.installedOverDelivered, row.unit, lang) }) : null,
                ].filter((entry): entry is string => Boolean(entry));
                const red = 'font-semibold text-red-700 dark:text-red-300';
                return (
                  <TableRow key={row.materialId} className={cn(gaps.length > 0 && 'bg-red-50/60 dark:bg-red-950/30')} data-testid={`material-check-row-${row.materialId}`}>
                    <TableCell className="max-w-56 font-medium">
                      <span className="block truncate">{row.name}</span>
                    </TableCell>
                    <TableCell className="text-right text-sm whitespace-nowrap tabular-nums">
                      {qty(row, row.planned)}
                      {row.plannedByHand > 0 ? <span className="block text-[11px] font-normal text-foreground/80">{t('plannedByHand', { quantity: quantityWithUnit(row.plannedByHand, row.unit, lang) })}</span> : null}
                    </TableCell>
                    <TableCell className={cn('text-right text-sm whitespace-nowrap tabular-nums', row.gaps.toOrder > 0 && red)}>{qty(row, row.ordered)}</TableCell>
                    <TableCell className={cn('text-right text-sm whitespace-nowrap tabular-nums', (row.gaps.notDelivered > 0 || row.gaps.installedOverDelivered > 0) && red)}>
                      {qty(row, row.delivered)}
                      {row.fromDepot > 0 ? <span className="block text-[11px] font-normal text-foreground/80">{t('fromDepot', { quantity: quantityWithUnit(row.fromDepot, row.unit, lang) })}</span> : null}
                    </TableCell>
                    <TableCell className="text-right text-sm whitespace-nowrap tabular-nums" data-testid={`material-check-on-site-${row.materialId}`}>{qty(row, row.onSite)}</TableCell>
                    <TableCell className={cn('text-right text-sm whitespace-nowrap tabular-nums', row.gaps.installedOverDelivered > 0 && red)}>{row.installed === null ? '–' : qty(row, row.installed)}</TableCell>
                    <TableCell className="text-xs">
                      {gaps.length === 0 ? (
                        <span className="text-emerald-800 dark:text-emerald-200">{t('noGap')}</span>
                      ) : (
                        <ul className={cn('space-y-0.5', red)} data-testid={`material-check-gaps-${row.materialId}`}>
                          {gaps.map((gap) => (
                            <li key={gap}>{gap}</li>
                          ))}
                        </ul>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
