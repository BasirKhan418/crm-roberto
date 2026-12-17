'use client';

import { Fragment } from 'react';
import Link from 'next/link';

import { CornerDownRightIcon, DownloadIcon, FileMinusIcon } from 'lucide-react';

import { InvoiceKindBadge } from '@/components/invoices/InvoiceKindBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import EmptyState from '@/components/ui/EmptyState';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { BillingCreditNoteRow, BillingInvoiceRow } from '@/hooks/useProjectBilling';
import { formatCents, paidStatusKey, type UiLocale } from '@/lib/construction/billing-ui';
import { retentionAfterCredits } from '@/lib/construction/project-finance';
import { translate } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const PAID_STYLES: Record<string, string> = {
  paid: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100',
  partial: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100',
  overdue: 'border-red-300 bg-red-50 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100',
  unpaid: 'border-slate-300 bg-white text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100',
  cancelled: 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200',
  credit: 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700 dark:bg-rose-950 dark:text-rose-100',
};

function PaidBadge({ statusKey, locale }: { statusKey: string; locale: UiLocale }) {
  return (
    <Badge variant="outline" className={cn('h-auto whitespace-normal', PAID_STYLES[statusKey])} data-status={statusKey}>
      {translate(locale, `billing.ui.invoices.status.${statusKey}`)}
    </Badge>
  );
}

/** Invoice dates are instants: shown as the Luxembourg calendar day. */
export function formatInvoiceDay(locale: UiLocale, value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Luxembourg' }).format(date);
}

type Group = { invoice: BillingInvoiceRow; credits: BillingCreditNoteRow[] };

/** Browser test 17 Dec 2026: the retention still withheld shrinks with the credit notes, as in the summary card above. */
function retentionShown(invoice: BillingInvoiceRow, credits: BillingCreditNoteRow[]): number {
  const amount = invoice.retention?.amount ?? 0;
  if (invoice.retention?.releasedAt) return amount;
  const creditedTtc = credits.reduce((sum, credit) => sum + Math.abs(credit.ttc), 0);
  return retentionAfterCredits(amount, invoice.ttc, creditedTtc);
}

function groupRows(invoices: BillingInvoiceRow[], creditNotes: BillingCreditNoteRow[]): { groups: Group[]; orphans: BillingCreditNoteRow[] } {
  const byOriginal = new Map<string, BillingCreditNoteRow[]>();
  const ids = new Set(invoices.map((invoice) => invoice.id));
  const orphans: BillingCreditNoteRow[] = [];
  for (const credit of creditNotes) {
    if (credit.originalInvoiceId && ids.has(credit.originalInvoiceId)) {
      byOriginal.set(credit.originalInvoiceId, [...(byOriginal.get(credit.originalInvoiceId) ?? []), credit]);
    } else {
      orphans.push(credit);
    }
  }
  return { groups: invoices.map((invoice) => ({ invoice, credits: byOriginal.get(invoice.id) ?? [] })), orphans };
}

/**
 * M07/F3: the project's invoices (number, kind badge, date, HT, TTC, paid status, PDF, credit-note action), each
 * followed by its credit notes; a table on desktop, cards on phones. Issued invoices have no edit action (immutable).
 */
export function BillingInvoicesList({
  invoices,
  creditNotes,
  locale,
  isMobile,
  canCreditNote,
  onCreditNote,
}: {
  invoices: BillingInvoiceRow[];
  creditNotes: BillingCreditNoteRow[];
  locale: UiLocale;
  isMobile: boolean;
  canCreditNote: boolean;
  onCreditNote: (invoice: BillingInvoiceRow) => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `billing.ui.invoices.${key}`, vars);
  const { groups, orphans } = groupRows(invoices, creditNotes);
  const numberOf = new Map(invoices.map((invoice) => [invoice.id, invoice.number]));

  if (invoices.length === 0 && creditNotes.length === 0) return <EmptyState message={t('empty')} />;

  const pdfLink = (id: string, number: string, compact: boolean) => (
    <Button type="button" variant="outline" size="sm" className={cn('min-h-10 sm:min-h-8', compact && 'px-2')} asChild>
      <a href={`/api/invoices/${id}/pdf?locale=${locale}`} aria-label={t('pdfAria', { number })} data-testid={`billing-invoice-pdf-${id}`}>
        <DownloadIcon className="size-3.5" aria-hidden />
        {t('pdf')}
      </a>
    </Button>
  );

  const creditAction = (invoice: BillingInvoiceRow) =>
    canCreditNote && invoice.credited < invoice.ht ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-10 sm:min-h-8"
        onClick={() => onCreditNote(invoice)}
        aria-label={t('creditNoteAria', { number: invoice.number })}
        data-testid="creditnote-open"
        data-invoice-id={invoice.id}
      >
        <FileMinusIcon className="size-3.5" aria-hidden />
        {t('creditNote')}
      </Button>
    ) : null;

  const numberLink = (id: string, number: string) => (
    <Link href={`/invoices/${id}`} className="font-semibold text-primary underline-offset-4 hover:underline">
      {number}
    </Link>
  );

  if (isMobile) {
    const creditCard = (credit: BillingCreditNoteRow, nested: boolean) => (
      <li key={credit.id} className={cn('space-y-1.5 rounded-xl border border-rose-200 bg-rose-50/40 p-3 text-sm dark:border-rose-900 dark:bg-rose-950/20', nested && 'ml-4')} data-testid={`billing-creditnote-${credit.id}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            {nested ? <CornerDownRightIcon className="size-3.5 text-muted-foreground" aria-hidden /> : null}
            {numberLink(credit.id, credit.number)}
          </span>
          <InvoiceKindBadge kind="credit_note" locale={locale} />
        </div>
        {credit.originalInvoiceId && numberOf.get(credit.originalInvoiceId) ? <p className="text-xs text-muted-foreground">{t('creditNoteOf', { number: numberOf.get(credit.originalInvoiceId) ?? '' })}</p> : null}
        <dl className="grid grid-cols-3 gap-2 text-xs">
          <div>
            <dt className="text-muted-foreground">{t('date')}</dt>
            <dd>{formatInvoiceDay(locale, credit.date)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('ht')}</dt>
            <dd className="font-medium tabular-nums">−{formatCents(locale, credit.ht)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('ttc')}</dt>
            <dd className="font-medium tabular-nums">−{formatCents(locale, credit.ttc)}</dd>
          </div>
        </dl>
        {credit.reason ? <p className="text-xs text-muted-foreground">{t('reason', { reason: credit.reason })}</p> : null}
        <div className="flex flex-wrap gap-2">{pdfLink(credit.id, credit.number, false)}</div>
      </li>
    );
    return (
      <ul className="space-y-3" data-testid="billing-invoices-cards">
        {groups.map(({ invoice, credits }) => (
          <Fragment key={invoice.id}>
            <li className="space-y-2 rounded-2xl border bg-card p-4 shadow-sm" data-testid={`billing-invoice-${invoice.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {numberLink(invoice.id, invoice.number)}
                <InvoiceKindBadge kind={invoice.kind} locale={locale} testId={`billing-invoice-kind-${invoice.id}`} />
              </div>
              <dl className="grid grid-cols-3 gap-2 text-xs">
                <div>
                  <dt className="text-muted-foreground">{t('date')}</dt>
                  <dd>{formatInvoiceDay(locale, invoice.date)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('ht')}</dt>
                  <dd className="font-medium tabular-nums">{formatCents(locale, invoice.ht)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('ttc')}</dt>
                  <dd className="font-medium tabular-nums">{formatCents(locale, invoice.ttc)}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <PaidBadge statusKey={paidStatusKey(invoice.status, invoice.ht > 0 && invoice.credited >= invoice.ht)} locale={locale} />
                <span className="text-muted-foreground">{t('paidAmount', { amount: formatCents(locale, invoice.paid) })}</span>
                {invoice.credited > 0 ? <span className="text-muted-foreground">{t('credited', { amount: formatCents(locale, invoice.credited) })}</span> : null}
                {invoice.retention && invoice.retention.amount > 0 ? (
                  <span className="text-muted-foreground" data-testid={`billing-invoice-retention-${invoice.id}`}>
                    {t(invoice.retention.releasedAt ? 'retentionReleased' : 'retentionWithheld', { amount: formatCents(locale, retentionShown(invoice, credits)) })}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {pdfLink(invoice.id, invoice.number, false)}
                {creditAction(invoice)}
              </div>
            </li>
            {credits.map((credit) => creditCard(credit, true))}
          </Fragment>
        ))}
        {orphans.map((credit) => creditCard(credit, false))}
      </ul>
    );
  }

  const creditRow = (credit: BillingCreditNoteRow, nested: boolean) => (
    <TableRow key={credit.id} className="bg-rose-50/40 dark:bg-rose-950/20" data-testid={`billing-creditnote-${credit.id}`}>
      <TableCell className="align-top">
        <div className={cn('flex items-start gap-1.5', nested && 'pl-4')}>
          {nested ? <CornerDownRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden /> : null}
          <div className="space-y-0.5">
            {numberLink(credit.id, credit.number)}
            {credit.originalInvoiceId && numberOf.get(credit.originalInvoiceId) ? <p className="text-xs text-muted-foreground">{t('creditNoteOf', { number: numberOf.get(credit.originalInvoiceId) ?? '' })}</p> : null}
            {credit.reason ? <p className="max-w-56 text-xs text-muted-foreground">{t('reason', { reason: credit.reason })}</p> : null}
          </div>
        </div>
      </TableCell>
      <TableCell className="align-top">
        <InvoiceKindBadge kind="credit_note" locale={locale} />
      </TableCell>
      <TableCell className="align-top text-xs whitespace-nowrap">{formatInvoiceDay(locale, credit.date)}</TableCell>
      <TableCell className="text-right align-top tabular-nums whitespace-nowrap">−{formatCents(locale, credit.ht)}</TableCell>
      <TableCell className="text-right align-top tabular-nums whitespace-nowrap">−{formatCents(locale, credit.ttc)}</TableCell>
      <TableCell className="align-top">
        <PaidBadge statusKey="credit" locale={locale} />
      </TableCell>
      <TableCell className="align-top">
        <div className="flex justify-end gap-2">{pdfLink(credit.id, credit.number, true)}</div>
      </TableCell>
    </TableRow>
  );

  return (
    <div className="overflow-x-auto rounded-xl border bg-card" role="region" aria-label={t('region')} tabIndex={0} data-testid="billing-invoices-table">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('number')}</TableHead>
            <TableHead>{t('kind')}</TableHead>
            <TableHead>{t('date')}</TableHead>
            <TableHead className="text-right">{t('ht')}</TableHead>
            <TableHead className="text-right">{t('ttc')}</TableHead>
            <TableHead>{t('payment')}</TableHead>
            <TableHead className="text-right">{t('actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map(({ invoice, credits }) => (
            <Fragment key={invoice.id}>
              <TableRow data-testid={`billing-invoice-${invoice.id}`}>
                <TableCell className="align-top">{numberLink(invoice.id, invoice.number)}</TableCell>
                <TableCell className="align-top">
                  <InvoiceKindBadge kind={invoice.kind} locale={locale} testId={`billing-invoice-kind-${invoice.id}`} />
                </TableCell>
                <TableCell className="align-top text-xs whitespace-nowrap">{formatInvoiceDay(locale, invoice.date)}</TableCell>
                <TableCell className="text-right align-top tabular-nums whitespace-nowrap">{formatCents(locale, invoice.ht)}</TableCell>
                <TableCell className="text-right align-top tabular-nums whitespace-nowrap">{formatCents(locale, invoice.ttc)}</TableCell>
                <TableCell className="align-top">
                  <div className="flex flex-col items-start gap-1 text-xs">
                    <PaidBadge statusKey={paidStatusKey(invoice.status, invoice.ht > 0 && invoice.credited >= invoice.ht)} locale={locale} />
                    <span className="text-muted-foreground">{t('paidAmount', { amount: formatCents(locale, invoice.paid) })}</span>
                    {invoice.credited > 0 ? <span className="text-muted-foreground">{t('credited', { amount: formatCents(locale, invoice.credited) })}</span> : null}
                {invoice.retention && invoice.retention.amount > 0 ? (
                  <span className="text-muted-foreground" data-testid={`billing-invoice-retention-${invoice.id}`}>
                    {t(invoice.retention.releasedAt ? 'retentionReleased' : 'retentionWithheld', { amount: formatCents(locale, retentionShown(invoice, credits)) })}
                  </span>
                ) : null}
                  </div>
                </TableCell>
                <TableCell className="align-top">
                  <div className="flex flex-wrap justify-end gap-2">
                    {pdfLink(invoice.id, invoice.number, true)}
                    {creditAction(invoice)}
                  </div>
                </TableCell>
              </TableRow>
              {credits.map((credit) => creditRow(credit, true))}
            </Fragment>
          ))}
          {orphans.map((credit) => creditRow(credit, false))}
        </TableBody>
      </Table>
    </div>
  );
}
