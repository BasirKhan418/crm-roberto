'use client';

import type { ReactNode } from 'react';

import { formatPlanningDay } from '@/components/planning/planning-shared';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import type { CompletionAmendmentLine, CompletionWorkLine } from '@/hooks/useCompletionReports';
import type { CompletionStatus } from '@/lib/construction/constants';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** M07/F4: small pieces shared by the Completion tab, the on-site signing screen and the public page. */

export const intlLocale = (locale: TranslationLocale) => (locale === 'fr' ? 'fr-FR' : 'en-GB');

export function completionT(locale: TranslationLocale) {
  return (key: string, vars?: Record<string, string | number>) => translate(locale, `completion.ui.${key}`, vars);
}

/** "YYYY-MM-DD" → long day label in the user locale (UTC: days are calendar days). */
export function formatCompletionDay(locale: TranslationLocale, day: string | null | undefined): string {
  if (!day) return '—';
  return formatPlanningDay(locale, day.slice(0, 10), { day: 'numeric', month: 'long', year: 'numeric' });
}

export function formatInstant(locale: TranslationLocale, iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Luxembourg' }).format(new Date(iso));
}

const STATUS_CLASSES: Record<CompletionStatus, string> = {
  draft: 'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100',
  sent: 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100',
  signed: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100',
  refused: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100',
  superseded: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100',
};

/** Status as text (never colour alone). */
export function CompletionStatusBadge({ status, locale, className }: { status: CompletionStatus; locale: TranslationLocale; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', STATUS_CLASSES[status], className)} data-testid="completion-status" data-status={status}>
      {completionT(locale)(`status.${status}`)}
    </span>
  );
}

const quantity = (locale: TranslationLocale, value: number) => new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 3 }).format(value);
const percent = (locale: TranslationLocale, value: number) => `${new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 1 }).format(value)} %`;

/**
 * Read-only work snapshot: a table from md up (inside a focusable scroll region), cards on phones. The amount column
 * exists only when the API sent amounts (technicians / hidden amounts: no column at all, never "€0.00").
 */
export function CompletionWorkTable({ lines, locale, idPrefix }: { lines: CompletionWorkLine[]; locale: TranslationLocale; idPrefix: string }) {
  const t = completionT(locale);
  const showAmounts = lines.some((line) => typeof line.contractAmountExclTax === 'number');
  if (lines.length === 0) return <p className="text-sm text-muted-foreground">{t('work.empty')}</p>;
  return (
    <>
      <ul className="space-y-2 md:hidden" data-testid={`${idPrefix}-work-cards`}>
        {lines.map((line, index) => (
          <li key={line.workItemId ?? `${line.number}-${index}`} className="rounded-md border p-3 text-sm">
            <p className="font-medium break-words">{[line.number, line.description].filter(Boolean).join(' · ')}</p>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted-foreground">{t('work.contract')}</dt>
              <dd className="text-right tabular-nums">{`${quantity(locale, line.contractQuantity)} ${line.unit ?? ''}`.trim()}</dd>
              <dt className="text-muted-foreground">{t('work.completed')}</dt>
              <dd className="text-right tabular-nums">{`${quantity(locale, line.completedQuantity)} ${line.unit ?? ''}`.trim()}</dd>
              <dt className="text-muted-foreground">{t('work.percent')}</dt>
              <dd className="text-right tabular-nums">{percent(locale, line.completedPercent)}</dd>
              {showAmounts && typeof line.contractAmountExclTax === 'number' ? (
                <>
                  <dt className="text-muted-foreground">{t('work.amount')}</dt>
                  <dd className="text-right tabular-nums">
                    <PriceDisplay cents={line.contractAmountExclTax} locale={intlLocale(locale)} />
                  </dd>
                </>
              ) : null}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-md border md:block" tabIndex={0} role="region" aria-label={t('work.title')} data-testid={`${idPrefix}-work-table`}>
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('work.number')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('work.description')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('work.contract')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('work.completed')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('work.percent')}
              </th>
              {showAmounts ? (
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t('work.amount')}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={line.workItemId ?? `${line.number}-${index}`} className="border-t">
                <td className="px-3 py-2 whitespace-nowrap">{line.number ?? '—'}</td>
                <td className="px-3 py-2">{line.description}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{`${quantity(locale, line.contractQuantity)} ${line.unit ?? ''}`.trim()}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{`${quantity(locale, line.completedQuantity)} ${line.unit ?? ''}`.trim()}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{percent(locale, line.completedPercent)}</td>
                {showAmounts ? (
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                    {typeof line.contractAmountExclTax === 'number' ? <PriceDisplay cents={line.contractAmountExclTax} locale={intlLocale(locale)} /> : '—'}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Accepted amendments (number, title; the amount only when the API sent it). */
export function CompletionAmendmentList({ lines, locale }: { lines: CompletionAmendmentLine[]; locale: TranslationLocale }) {
  const t = completionT(locale);
  if (lines.length === 0) return <p className="text-sm text-muted-foreground">{t('amendments.empty')}</p>;
  return (
    <ul className="divide-y rounded-md border text-sm">
      {lines.map((line, index) => (
        <li key={line.amendmentId ?? `${line.number}-${index}`} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
          <span className="min-w-0 break-words">
            {line.number ? <span className="mr-2 font-medium">{line.number}</span> : null}
            {line.title}
          </span>
          {typeof line.netExclTax === 'number' ? (
            <span className="tabular-nums">
              <PriceDisplay cents={line.netExclTax} locale={intlLocale(locale)} />
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Section with a heading (h3) and content. */
export function CompletionSection({ title, id, children, actions }: { title: string; id: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-sm font-semibold">
          {title}
        </h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
