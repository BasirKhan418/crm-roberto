'use client';

/**
 * Client report 27 Dec 2026: the top of the invoice page. Three separate statuses (validation, sending with its date
 * and recipient, payment) and the amounts (total, paid, outstanding). A draft shows its total only: nothing can be
 * sent, paid or reminded before it is validated.
 */
import type { ReactNode } from 'react';

import { InvoiceSendStatusBadge, InvoiceValidationBadge } from '@/components/invoices/InvoiceSendStatusBadge';
import { InvoiceStatusBadge, type InvoiceStatus } from '@/components/ui/InvoiceStatusBadge';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { translate } from '@/lib/i18n/messages';
import type { InvoiceSendState } from '@/lib/invoices/send-state';
import { cn } from '@/lib/utils';

const TEXT = {
  en: { validation: 'Validation', payment: 'Payment', total: 'Total incl. tax', paid: 'Amount paid', credited: 'Credit notes applied', outstanding: 'Outstanding' },
  fr: { validation: 'Validation', payment: 'Paiement', total: 'Total TTC', paid: 'Montant payé', credited: 'Avoirs imputés', outstanding: 'Reste à payer' },
};

function Cell({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border/60 bg-background px-3 py-2.5" data-testid={testId}>
      <p className="mb-1 text-xs text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

export function InvoiceOverview({
  locale,
  status,
  sendState,
  totalCents,
  paidCents,
  creditedCents,
  outstandingCents,
  creditNote,
  fullyCredited,
}: {
  locale: 'en' | 'fr';
  status: InvoiceStatus;
  sendState: InvoiceSendState;
  totalCents: number;
  paidCents: number;
  creditedCents: number;
  outstandingCents: number;
  creditNote: boolean;
  fullyCredited: boolean;
}) {
  const t = TEXT[locale];
  const priceLocale = locale === 'fr' ? 'fr-FR' : 'en-GB';
  const draft = status === 'draft';
  const amount = 'block whitespace-nowrap text-lg font-semibold tabular-nums';
  return (
    <section className="space-y-3 rounded-xl border border-border/60 bg-card/80 p-3.5 print:hidden" data-testid="invoice-overview">
      <div className={cn('grid gap-3', draft ? 'sm:grid-cols-2' : 'sm:grid-cols-3')}>
        <Cell label={t.validation}>
          <InvoiceValidationBadge draft={draft} locale={locale} />
        </Cell>
        {draft ? (
          <Cell label={t.total} testId="invoice-overview-total">
            <PriceDisplay cents={totalCents} locale={priceLocale} className={amount} />
          </Cell>
        ) : (
          <>
            <Cell label={translate(locale, 'sendDialog.status.label')}>
              <InvoiceSendStatusBadge state={sendState} locale={locale} details />
            </Cell>
            <Cell label={t.payment}>
              <InvoiceStatusBadge status={status} creditNote={creditNote} fullyCredited={fullyCredited} locale={locale} />
            </Cell>
          </>
        )}
      </div>
      {draft ? null : (
        <div className={cn('grid gap-3', creditNote ? 'sm:grid-cols-1' : creditedCents > 0 ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
          <Cell label={t.total} testId="invoice-overview-total">
            <PriceDisplay cents={creditNote ? -totalCents : totalCents} locale={priceLocale} className={amount} />
          </Cell>
          {creditNote ? null : (
            <>
              <Cell label={t.paid} testId="invoice-overview-paid">
                <PriceDisplay cents={paidCents} locale={priceLocale} className={cn(amount, paidCents > 0 && 'text-emerald-700 dark:text-emerald-400')} />
              </Cell>
              {creditedCents > 0 ? (
                <Cell label={t.credited}>
                  <PriceDisplay cents={-creditedCents} locale={priceLocale} className={amount} />
                </Cell>
              ) : null}
              <Cell label={t.outstanding} testId="invoice-overview-outstanding">
                <PriceDisplay cents={outstandingCents} locale={priceLocale} className={cn(amount, outstandingCents > 0 && 'text-amber-700 dark:text-amber-400')} />
              </Cell>
            </>
          )}
        </div>
      )}
    </section>
  );
}
