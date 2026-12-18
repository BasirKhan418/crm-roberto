'use client';

import { ReceiptIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';

import { claimText } from '@/components/garage/claims/claim-ui';
import { useLocale } from '@/components/providers/locale-provider';
import { InvoiceStatusBadge, type InvoiceStatus } from '@/components/ui/InvoiceStatusBadge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiMessageText } from '@/hooks/business-query';
import { formatInvoiceDisplayNumber } from '@/lib/i18n/messages';
import { invoiceClaimPayer, previewClaimInvoice, useClaimBilling, type ClaimInvoicePreview, type ClaimItem, type ClaimPayerRow } from '@/hooks/useClaims';
import { formatDay } from '@/lib/business-center/format';
import { formatCents } from '@/lib/construction/billing-ui';

/**
 * Garage sector (§15): payment allocation of a claim. One row per payer (insurer, customer): its share incl. VAT,
 * its invoice (created here, exactly the share), received and outstanding. Shown to users who see project finances.
 */
export function ClaimBillingTab({ claim, canInvoice, onChanged }: { claim: ClaimItem; canInvoice: boolean; onChanged: () => void }) {
  const { locale } = useLocale();
  const t = claimText(locale);
  const { billing, isLoading, mutate } = useClaimBilling(claim._id);
  const [busy, setBusy] = useState<string | null>(null);
  const money = (cents: number) => formatCents(locale === 'en' ? 'en' : 'fr', cents);

  const [preview, setPreview] = useState<ClaimInvoicePreview | null>(null);

  // Garage QA report 18 Dec 2026 (G8): « Facturer » first shows the invoice; the number is given on « Confirmer ».
  async function openPreview(payer: ClaimPayerRow['payer']) {
    setBusy(payer);
    const result = await previewClaimInvoice(claim._id, payer, locale === 'en' ? 'en' : 'fr');
    setBusy(null);
    if (!result.ok) return void toast.error(apiMessageText(locale, result.message));
    setPreview(result.item);
  }

  async function create(payer: ClaimPayerRow['payer']) {
    setBusy(payer);
    const result = await invoiceClaimPayer(claim._id, payer, locale === 'en' ? 'en' : 'fr');
    setBusy(null);
    setPreview(null);
    if (!result.ok) return void toast.error(apiMessageText(locale, result.message));
    toast.success(t('billing.created', { number: formatInvoiceDisplayNumber(locale, result.data.item.invoiceNumber) }));
    void mutate();
    onChanged();
  }

  if (isLoading || !billing) return <Skeleton className="h-48 w-full rounded-2xl" />;

  return (
    <Card data-testid="claim-billing">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ReceiptIcon className="size-4" aria-hidden />
          {t('billing.title')}
        </CardTitle>
        <CardDescription>
          {t('billing.hint')} {t('billing.vat', { rate: billing.vatRate, treatment: t(`vatTreatments.${billing.vatTreatment}`) })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!billing.decided || !billing.repairAmount ? (
          <p className="text-sm text-muted-foreground">{t('billing.noDecision')}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('billing.columns.payer')}</TableHead>
                  <TableHead className="text-right">{t('billing.columns.allocated')}</TableHead>
                  <TableHead>{t('billing.columns.invoice')}</TableHead>
                  <TableHead className="text-right">{t('billing.columns.received')}</TableHead>
                  <TableHead className="text-right">{t('billing.columns.outstanding')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {billing.payers.map((row) => (
                  <TableRow key={row.payer} data-testid={`claim-payer-${row.payer}`}>
                    <TableCell>
                      <div className="font-medium">{t(`billing.payers.${row.payer}`)}</div>
                      <div className="text-xs text-muted-foreground">{row.client?.name ?? '—'}</div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(row.allocated)}</TableCell>
                    <TableCell>
                      {row.invoice ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/invoices/${row.invoice._id}`} className="font-medium underline-offset-4 hover:underline">
                            {formatInvoiceDisplayNumber(locale, row.invoice.invoiceNumber)}
                          </Link>
                          <InvoiceStatusBadge status={row.invoice.status as InvoiceStatus} locale={locale} />
                        </div>
                      ) : row.allocated === 0 ? (
                        <span className="text-sm text-muted-foreground">{t('billing.nothing')}</span>
                      ) : row.payer === 'insurer' && !row.client ? (
                        <span className="text-sm text-muted-foreground">{t('billing.noInsurer')}</span>
                      ) : canInvoice ? (
                        <Button type="button" size="sm" className="min-h-9" disabled={busy !== null} onClick={() => void openPreview(row.payer)} data-testid={`claim-invoice-${row.payer}`}>
                          {t('billing.create')}
                        </Button>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(row.received)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(row.outstanding)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-semibold">{t('billing.total')}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{money(billing.totals.allocated)}</TableCell>
                  <TableCell />
                  <TableCell className="text-right font-semibold tabular-nums">{money(billing.totals.received)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{money(billing.totals.outstanding)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{t('vatHint')}</p>
      </CardContent>
      <Dialog open={preview !== null} onOpenChange={(open) => (!open && busy === null ? setPreview(null) : undefined)}>
        <DialogContent className="sm:max-w-2xl" data-testid="claim-invoice-preview">
          <DialogHeader>
            <DialogTitle>{preview ? t('billing.preview.title', { payer: t(`billing.payers.${preview.payer}`) }) : ''}</DialogTitle>
            <DialogDescription>{t('billing.preview.hint')}</DialogDescription>
          </DialogHeader>
          {preview ? (
            <div className="space-y-3 text-sm">
              <dl className="grid gap-2 sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">{t('billing.preview.recipient')}</dt>
                  <dd className="font-medium" data-testid="claim-invoice-preview-recipient">{preview.recipient.name}</dd>
                  {preview.recipient.address ? <dd className="text-xs whitespace-pre-line text-muted-foreground">{preview.recipient.address}</dd> : null}
                  {preview.recipient.email ? <dd className="text-xs text-muted-foreground">{preview.recipient.email}</dd> : null}
                </div>
                <div className="space-y-1">
                  {preview.insured ? (
                    <div>
                      <dt className="text-xs text-muted-foreground">{t('billing.preview.insured')}</dt>
                      <dd className="font-medium">{preview.insured}</dd>
                    </div>
                  ) : null}
                  {preview.vehicle ? (
                    <div>
                      <dt className="text-xs text-muted-foreground">{t('billing.preview.vehicle')}</dt>
                      <dd className="font-medium">{preview.vehicle}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('billing.preview.dueDate')}</dt>
                    <dd className="font-medium">{preview.dueDate ? formatDay(locale, preview.dueDate) : '—'}</dd>
                  </div>
                </div>
              </dl>
              <p className="font-medium">{preview.subject}</p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('billing.preview.line')}</TableHead>
                    <TableHead className="text-right">{t('billing.preview.exclVat')}</TableHead>
                    <TableHead className="text-right">{t('billing.preview.vat')}</TableHead>
                    <TableHead className="text-right">{t('billing.preview.inclVat')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.lines.map((line, index) => (
                    <TableRow key={index}>
                      <TableCell>{line.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(line.totalExcludingTax)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {money(line.vatAmount)} <span className="text-xs text-muted-foreground">({line.vatRate} %)</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(line.totalIncludingTax)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="font-semibold">{t('billing.total')}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{money(preview.totals.totalExcludingTax)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{money(preview.totals.totalVat)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums" data-testid="claim-invoice-preview-total">{money(preview.totals.totalIncludingTax)}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
              {preview.notes ? <p className="text-xs text-muted-foreground">{preview.notes}</p> : null}
              <p className="rounded-md border border-amber-300/60 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">{t('billing.preview.numberWarning')}</p>
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => setPreview(null)}>
              {t('billing.preview.cancel')}
            </Button>
            <Button type="button" disabled={busy !== null || !preview} onClick={() => preview && void create(preview.payer)} data-testid="claim-invoice-confirm">
              {t('billing.preview.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
