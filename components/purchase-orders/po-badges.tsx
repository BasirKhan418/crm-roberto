'use client';

import { AlertTriangleIcon, CalendarClockIcon, PackageMinusIcon } from 'lucide-react';

import type { PurchaseOrderRiskFlag, PurchaseOrderStatus } from '@/lib/materials/constants';
import { orderedRiskFlags } from '@/lib/materials/ui-po';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const PILL = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold';

const STATUS_STYLES: Record<PurchaseOrderStatus, string> = {
  draft: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  pending_approval: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  approved: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  sent: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900/60 dark:text-indigo-100',
  partially_received: 'bg-violet-100 text-violet-900 dark:bg-violet-900/60 dark:text-violet-100',
  received: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  cancelled: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100',
};

/** M06/F2: purchase-order status pill (colour + text). */
export function PoStatusBadge({ locale, status, testId }: { locale: TranslationLocale; status: PurchaseOrderStatus; testId?: string }) {
  return (
    <span className={cn(PILL, STATUS_STYLES[status])} data-testid={testId} data-status={status}>
      {translate(locale, `purchaseOrders.ui.statusLabel.${status}`)}
    </span>
  );
}

const RISK_ICONS: Record<PurchaseOrderRiskFlag, typeof AlertTriangleIcon> = {
  overdue: CalendarClockIcon,
  short_delivery: PackageMinusIcon,
  needed_before_expected: AlertTriangleIcon,
};

/** M06/F2: delivery risk pills (overdue / short delivery / needed before expected), each with an icon AND a text label. */
export function PoRiskBadges({ locale, flags, testIdPrefix }: { locale: TranslationLocale; flags: readonly PurchaseOrderRiskFlag[]; testIdPrefix?: string }) {
  const ordered = orderedRiskFlags(flags);
  if (ordered.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {ordered.map((flag) => {
        const Icon = RISK_ICONS[flag];
        return (
          <span key={flag} className={cn(PILL, 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-100')} data-testid={testIdPrefix ? `${testIdPrefix}-${flag}` : undefined}>
            <Icon className="size-3" aria-hidden />
            {translate(locale, `purchaseOrders.ui.risk.${flag}`)}
          </span>
        );
      })}
    </span>
  );
}
