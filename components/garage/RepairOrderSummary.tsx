'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import type { RepairOrderItem } from '@/hooks/useProjects';
import { useWorkshopResources } from '@/hooks/useWorkshop';
import { translate } from '@/lib/i18n/messages';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';

const PRIORITY_STYLES: Record<string, string> = {
  low: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  normal: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
  high: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  urgent: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
};

export function PriorityBadge({ priority }: { priority: string | null | undefined }) {
  const { locale } = useLocale();
  const value = priority ?? 'normal';
  return (
    <Badge variant="secondary" className={PRIORITY_STYLES[value] ?? PRIORITY_STYLES.normal} data-testid="ro-priority-badge">
      {translate(locale, `garage.repairOrder.priorities.${value}`)}
    </Badge>
  );
}

function when(locale: string, value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'fr-LU', { dateStyle: 'medium', timeStyle: 'short', timeZone: BUSINESS_TIME_ZONE }).format(date);
}

/** Garage overview card of a repair order: priority, bay, arrival / expected completion / collection, diagnosis. */
export function RepairOrderSummary({ repairOrder }: { repairOrder: RepairOrderItem | null | undefined }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `garage.repairOrder.${key}`);
  const { resources } = useWorkshopResources(Boolean(repairOrder?.resourceId), true);
  const notSet = translate(locale, 'projects.ui.notSet');
  const resource = repairOrder?.resourceId ? resources?.find((item) => item._id === repairOrder.resourceId)?.name ?? '…' : notSet;
  const rows: Array<[string, string]> = [
    [t('resource'), resource],
    [t('arrivalAt'), when(locale, repairOrder?.arrivalAt) ?? notSet],
    [t('expectedCompletionAt'), when(locale, repairOrder?.expectedCompletionAt) ?? notSet],
    [t('pickupAt'), when(locale, repairOrder?.pickupAt) ?? notSet],
  ];
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="repair-order-summary" data-testid="repair-order-summary">
      <div className="flex items-center justify-between gap-2">
        <h2 id="repair-order-summary" className="text-base font-semibold">
          {t('section')}
        </h2>
        <PriorityBadge priority={repairOrder?.priority} />
      </div>
      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="space-y-0.5">
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-0.5">
        <p className="text-xs font-medium text-muted-foreground">{t('diagnosis')}</p>
        <p className="whitespace-pre-wrap text-sm" data-testid="ro-diagnosis-text">
          {repairOrder?.diagnosis || notSet}
        </p>
      </div>
    </section>
  );
}
