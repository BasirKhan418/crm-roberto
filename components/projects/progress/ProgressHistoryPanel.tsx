'use client';

import { Loader2Icon } from 'lucide-react';

import { ResponsivePanel } from '@/components/business/ResponsivePanel';
import { MediaThumbs, formatDateTime } from '@/components/projects/amendments/amendment-shared';
import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { useProgressHistory } from '@/hooks/useProjectProgress';
import { historyDeltas, type ProgressSummaryRow } from '@/lib/construction/ui-progress';
import { translate } from '@/lib/i18n/messages';
import { formatQuantity, formatQuantityWithUnit } from '@/lib/materials/ui-format';

/**
 * M07/F1: progress history of one work item (GET …/work-items/[id]/progress, newest first, "Load more"):
 * who, when, the cumulative value, what was typed, the note, photo count, correction / overrun badges (with text).
 */
export function ProgressHistoryPanel({ projectId, item, onOpenChange }: { projectId: string; item: ProgressSummaryRow | null; onOpenChange: (open: boolean) => void }) {
  const { locale } = useLocale();
  return (
    <ResponsivePanel open={Boolean(item)} onOpenChange={onOpenChange} title={translate(locale, 'progress.ui.historyTitle')} description={item ? [item.number, item.description].filter(Boolean).join(' ') : undefined} testId="progress-history-drawer">
      {item ? <HistoryList key={item._id} projectId={projectId} item={item} /> : null}
    </ResponsivePanel>
  );
}

function HistoryList({ projectId, item }: { projectId: string; item: ProgressSummaryRow }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `progress.ui.${key}`, vars);
  const { items, hasMore, loadingMore, loadMore, isLoading, error, mutate } = useProgressHistory(projectId, item._id);

  if (error && !items) {
    return (
      <div className="space-y-2 pt-2">
        <ErrorMessage message={t('historyLoadFailed')} />
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void mutate()}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (isLoading && !items) {
    return (
      <div className="space-y-2 pt-2" role="status" aria-label={t('loading')}>
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (!items || items.length === 0) return <EmptyState message={t('historyEmpty')} />;
  // Client spec 21 Dec 2026 §3.1: each entry shows what was added that day (« +30 m² »), next to the running total.
  const deltas = historyDeltas(items, !hasMore);
  return (
    <div className="space-y-3 pt-2">
      <ol className="space-y-2" data-testid="progress-history-list">
        {items.map((entry, index) => (
          <li key={entry._id} className="rounded-lg border p-3 text-sm" data-testid={`progress-history-entry-${entry._id}`}>
            <div className="flex flex-wrap items-center gap-2">
              {deltas[index] !== null && deltas[index] !== 0 && item.contractQuantity > 0 ? (
                <span className="rounded bg-muted px-1.5 py-0.5 font-semibold tabular-nums" data-testid={`progress-history-delta-${entry._id}`}>
                  {(deltas[index] as number) > 0 ? '+' : '−'}
                  {formatQuantityWithUnit(locale, Math.abs(deltas[index] as number), item.unit)}
                </span>
              ) : null}
              <span className="font-semibold tabular-nums">{t('historyValue', { percent: formatQuantity(locale, entry.cumulativePercent), quantity: formatQuantityWithUnit(locale, entry.cumulativeQuantity, item.unit) })}</span>
              {entry.isCorrection ? (
                <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-900">
                  {t('correction')}
                </Badge>
              ) : null}
              {entry.overrun ? (
                <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">
                  {t('overrun')}
                </Badge>
              ) : null}
            </div>
            <p className="text-muted-foreground">{t('historyBy', { name: entry.recordedBy?.name || t('someone'), date: formatDateTime(locale, entry.recordedAt) })}</p>
            <p className="text-muted-foreground">{t('historyInput', { value: entry.mode === 'percent' ? `${formatQuantity(locale, entry.inputValue)} %` : formatQuantityWithUnit(locale, entry.inputValue, item.unit) })}</p>
            {entry.note ? <p className="mt-1 break-words whitespace-pre-line">{entry.note}</p> : null}
            {entry.mediaIds.length > 0 ? (
              <div className="mt-2 space-y-1">
                <p className="text-muted-foreground">{t('photos', { count: entry.mediaIds.length })}</p>
                <MediaThumbs projectId={projectId} ids={entry.mediaIds} alt={(index) => t('photoAlt', { index })} />
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      {hasMore ? (
        <Button type="button" variant="outline" className="min-h-11 w-full" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {t('loadMore')}
        </Button>
      ) : null}
    </div>
  );
}
