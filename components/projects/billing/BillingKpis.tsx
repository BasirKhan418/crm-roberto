'use client';

import KpiCards, { type KpiCard } from '@/components/ui/KpiCards';
import type { BillingSummary } from '@/hooks/useProjectBilling';
import { billingBarWidths, formatCents, formatPercent, formatSignedCents, type UiLocale } from '@/lib/construction/billing-ui';
import { translate } from '@/lib/i18n/messages';

/**
 * M07/F3: the seven billing KPIs (testids billing-kpi-<key>) and the stacked bar invoiced / completed-not-invoiced /
 * remaining. Every amount is the server's (summary); the bar's widths are presentation only and every segment is also
 * written out as text (colour is never the only signal).
 */
export function BillingKpis({ summary, locale }: { summary: BillingSummary; locale: UiLocale }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `billing.ui.${key}`, vars);
  const cards: KpiCard[] = [
    {
      key: 'contractTotal',
      label: t('kpi.contractTotal'),
      amount: summary.CT,
      variant: 'slate',
      icon: 'file-text',
      footnote: t('kpi.contractFootnote', { amount: formatSignedCents(locale, summary.A) }),
      testId: 'billing-kpi-contractTotal',
    },
    {
      key: 'completed',
      label: t('kpi.completed'),
      amount: summary.W,
      variant: 'blue',
      icon: 'bar-chart',
      footnote: t('kpi.completedFootnote', { percent: formatPercent(locale, summary.percentComplete) }),
      testId: 'billing-kpi-completed',
    },
    { key: 'invoiced', label: t('kpi.invoiced'), amount: summary.I, variant: 'default', icon: 'receipt', footnote: t('kpi.exclTax'), testId: 'billing-kpi-invoiced' },
    { key: 'paid', label: t('kpi.paid'), amount: summary.PAID, variant: 'green', icon: 'check-circle', footnote: t('kpi.inclTax'), testId: 'billing-kpi-paid' },
    {
      key: 'outstanding',
      label: t('kpi.outstanding'),
      amount: summary.OUT,
      variant: summary.OUT > 0 ? 'orange' : 'default',
      icon: 'clock',
      footnote: t('kpi.inclTax'),
      testId: 'billing-kpi-outstanding',
    },
    { key: 'remaining', label: t('kpi.remaining'), amount: summary.R, variant: 'default', icon: 'dollar', footnote: t('kpi.exclTax'), testId: 'billing-kpi-remaining' },
    {
      key: 'completedNotInvoiced',
      label: t('kpi.completedNotInvoiced'),
      amount: summary.WNI,
      variant: summary.WNI > 0 ? 'orange' : 'default',
      icon: 'alert-triangle',
      footnote: t('kpi.exclTax'),
      testId: 'billing-kpi-completedNotInvoiced',
    },
  ];
  const widths = billingBarWidths(summary);
  const invoicedPercent = summary.CT > 0 ? formatPercent(locale, Math.round(widths.invoiced * 100) / 100) : formatPercent(locale, 0);

  return (
    <div className="space-y-3">
      <KpiCards cards={cards} locale={locale} cols={4} />
      <figure className="space-y-2 rounded-xl border bg-card p-3" data-testid="billing-progress-bar">
        <figcaption className="text-xs font-semibold text-muted-foreground">{t('bar.label')}</figcaption>
        {summary.CT > 0 ? (
          <>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div className="h-full bg-sky-600" style={{ width: `${widths.invoiced}%` }} />
              <div className="h-full bg-amber-500 bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(255,255,255,0.35)_4px,rgba(255,255,255,0.35)_8px)]" style={{ width: `${widths.completedNotInvoiced}%` }} />
              <div className="h-full" style={{ width: `${widths.remaining}%` }} />
            </div>
            <ul className="grid gap-1 text-xs text-foreground sm:grid-cols-3">
              <li className="flex items-center gap-1.5">
                <span className="inline-block size-2.5 shrink-0 rounded-sm bg-sky-600" aria-hidden="true" />
                {t('bar.invoiced', { amount: formatCents(locale, summary.I), percent: invoicedPercent })}
              </li>
              <li className="flex items-center gap-1.5">
                <span className="inline-block size-2.5 shrink-0 rounded-sm bg-amber-500" aria-hidden="true" />
                {t('bar.completedNotInvoiced', { amount: formatCents(locale, summary.WNI) })}
              </li>
              <li className="flex items-center gap-1.5">
                <span className="inline-block size-2.5 shrink-0 rounded-sm border bg-muted" aria-hidden="true" />
                {t('bar.remaining', { amount: formatCents(locale, summary.R) })}
              </li>
            </ul>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">{t('bar.empty')}</p>
        )}
      </figure>
    </div>
  );
}
