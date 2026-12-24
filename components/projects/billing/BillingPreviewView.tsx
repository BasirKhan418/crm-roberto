'use client';

import { AlertTriangleIcon } from 'lucide-react';

import { unitText } from '@/lib/units/display';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { BillingDraft, VatPart } from '@/hooks/useProjectBilling';
import { formatCents, formatPercent, formatSignedCents, type UiLocale } from '@/lib/construction/billing-ui';
import { translate } from '@/lib/i18n/messages';
import { formatQuantity } from '@/lib/materials/ui-format';

/** VAT lines + totals of a server-computed document (invoice preview or credit-note preview). */
export function TotalsBlock({
  totals,
  vatByRate,
  locale,
  labels,
  totalTestId,
}: {
  totals: { totalExcludingTax: number; totalVat: number; totalIncludingTax: number };
  vatByRate: VatPart[];
  locale: UiLocale;
  labels: { ht: string; vat: (rate: string) => string; ttc: string };
  totalTestId: string;
}) {
  return (
    <dl className="space-y-1 rounded-xl border bg-muted/30 p-3 text-sm">
      <div className="flex justify-between gap-3">
        <dt>{labels.ht}</dt>
        <dd className="font-medium tabular-nums" data-testid={`${totalTestId}-ht`}>
          {formatCents(locale, totals.totalExcludingTax)}
        </dd>
      </div>
      {vatByRate.map((part) => (
        <div key={part.vatRate} className="flex justify-between gap-3 text-muted-foreground">
          <dt>{labels.vat(formatPercent(locale, part.vatRate))}</dt>
          <dd className="tabular-nums">{formatCents(locale, part.vatAmount)}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-3 border-t pt-1 text-base font-semibold">
        <dt>{labels.ttc}</dt>
        <dd className="tabular-nums" data-testid={totalTestId}>
          {formatCents(locale, totals.totalIncludingTax)}
        </dd>
      </div>
    </dl>
  );
}

/**
 * M07/F3: the wizard's step 3 — the invoice exactly as POST …/billing/preview computed it: progress table (or the
 * advance line), advance deduction, VAT, totals (testid billing-preview-total = TTC) and the contract summary after
 * this invoice. Nothing here is computed in the browser.
 */
export function BillingPreviewView({ draft, locale }: { draft: BillingDraft; locale: UiLocale }) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `billing.ui.preview.${key}`, vars);
  const hasProgress = draft.progressLines.length > 0;

  return (
    <div className="space-y-3" data-testid="billing-preview">
      <p className="text-sm font-semibold">{t('title')}</p>
      {draft.warnings.length > 0 ? (
        <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" role="note">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t('warningNegative', { count: draft.warnings.length })}
        </p>
      ) : null}

      {hasProgress ? (
        <div className="max-h-72 overflow-auto rounded-xl border [&>[data-slot=table-container]]:overflow-visible" role="region" aria-label={t('progressRegion')} tabIndex={0}>
          {/* This focusable region does the scrolling (both ways): the table's own wrapper must not scroll, or the keyboard can't reach it. */}
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>{t('colNumber')}</TableHead>
                <TableHead>{t('colDescription')}</TableHead>
                <TableHead className="text-right">{t('colContract')}</TableHead>
                <TableHead className="text-right">{t('colPrevious')}</TableHead>
                <TableHead className="text-right">{t('colCumulative')}</TableHead>
                <TableHead className="text-right">{t('colThis')}</TableHead>
                <TableHead className="text-right">{t('colPercent')}</TableHead>
                <TableHead className="text-right">{t('colAmount')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {draft.progressLines.map((line) => (
                <TableRow key={line.workItemId} data-testid={`billing-preview-line-${line.workItemId}`}>
                  <TableCell className="whitespace-nowrap">{line.number ?? '–'}</TableCell>
                  <TableCell className="min-w-40">{line.description}</TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">
                    {formatQuantity(locale, line.contractQuantity)} {unitText(line.unit)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">{formatQuantity(locale, line.previousQuantity)}</TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">{formatQuantity(locale, line.cumulativeQuantity)}</TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">{formatQuantity(locale, line.thisQuantity)}</TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">{formatPercent(locale, line.cumulativePercent)}</TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">{formatCents(locale, line.thisAmountExclTax)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <ul className="space-y-1 rounded-xl border p-3 text-sm">
          {draft.lineItems.map((line, index) => (
            <li key={index} className="flex justify-between gap-3">
              <span className="min-w-0">{line.name}</span>
              <span className="shrink-0 tabular-nums">{formatCents(locale, line.totalExcludingTax)}</span>
            </li>
          ))}
        </ul>
      )}

      {hasProgress || draft.advanceRecovery.amountExclTax > 0 ? (
        // A <dl> holds only dt / dd groups (axe definition-list): the hint sits under it, in the same box.
        <div className="space-y-1 rounded-xl border p-3 text-sm">
          <dl className="space-y-1">
          {hasProgress ? (
            <div className="flex justify-between gap-3">
              <dt>{t('workBilled')}</dt>
              <dd className="tabular-nums">{formatCents(locale, draft.workBilled)}</dd>
            </div>
          ) : null}
          {draft.advanceRecovery.amountExclTax > 0 ? (
            <div className="flex justify-between gap-3" data-testid="billing-preview-advance-deduction">
              <dt>{t('advanceDeduction')}</dt>
              <dd className="tabular-nums">−{formatCents(locale, draft.advanceRecovery.amountExclTax)}</dd>
            </div>
          ) : null}
          </dl>
          <p className="text-xs text-muted-foreground">{t(`recoveryMode.${draft.recoveryMode}`)}</p>
        </div>
      ) : null}

      <TotalsBlock
        totals={draft.totals}
        vatByRate={draft.vatByRate}
        locale={locale}
        labels={{ ht: t('totalHt'), vat: (rate) => t('vat', { rate }), ttc: t('totalTtc') }}
        totalTestId="billing-preview-total"
      />

      {draft.retention ? (
        <div className="space-y-1 rounded-xl border p-3 text-sm" data-testid="billing-preview-retention">
          <dl className="space-y-1">
          <div className="flex justify-between gap-3">
            <dt>{t('retention', { percent: formatPercent(locale, draft.retention.percent) })}</dt>
            <dd className="tabular-nums">−{formatCents(locale, draft.retention.amount)}</dd>
          </div>
          <div className="flex justify-between gap-3 font-semibold">
            <dt>{t('netToPay')}</dt>
            <dd className="tabular-nums" data-testid="billing-preview-net-to-pay">
              {formatCents(locale, draft.retention.netToPay)}
            </dd>
          </div>
          </dl>
          <p className="text-xs text-muted-foreground">{t('retentionHint')}</p>
        </div>
      ) : null}

      <section className="rounded-xl border p-3 text-sm" aria-labelledby="billing-preview-contract">
        <h3 id="billing-preview-contract" className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t('contractSummary')}
        </h3>
        <dl className="space-y-1">
          <div className="flex justify-between gap-3">
            <dt>{t('c0')}</dt>
            <dd className="tabular-nums">{formatCents(locale, draft.after.C0)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>{t('amendments')}</dt>
            <dd className="tabular-nums">{formatSignedCents(locale, draft.after.A)}</dd>
          </div>
          <div className="flex justify-between gap-3 font-medium">
            <dt>{t('ct')}</dt>
            <dd className="tabular-nums">{formatCents(locale, draft.after.CT)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>{t('invoicedAfter')}</dt>
            <dd className="tabular-nums">{formatCents(locale, draft.after.I)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>{t('remainingAfter')}</dt>
            <dd className="tabular-nums" data-testid="billing-preview-remaining">
              {formatCents(locale, draft.after.R)}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
