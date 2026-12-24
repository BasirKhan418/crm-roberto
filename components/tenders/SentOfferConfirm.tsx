'use client';

/**
 * Client report 24 Dec 2026 P1-05: « Cette offre a déjà été envoyée le JJ/MM. Modifier les prix ? » before the first
 * change of a price after the send, and the comparison (price sent, current price, difference) shown at acceptance.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { TenderDetail } from '@/hooks/useTender';
import { translate } from '@/lib/i18n/messages';
import { computeTenderPricing, formatEuros, type PricingRow } from '@/lib/tenders/pricing';
import { offerChanges } from '@/lib/tenders/sent-offer';
import type { TenderZone } from '@/lib/tenders/zones';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';
const text = (locale: Locale, key: string, vars?: Record<string, string | number>) => translate(locale, `tenderResponse.sentOffer.${key}`, vars);
const day = (value: string | Date, locale: Locale) => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Luxembourg' }).format(new Date(value));

export function useSentOfferConfirm({ tender, locale }: { tender: TenderDetail; locale: Locale }): { run: (change: () => void) => void; confirmed: () => boolean; dialog: ReactNode } {
  const sentAt = tender.responseView?.answeredAt ?? null;
  // The confirmation given here, for the send it was given for (a new send asks again).
  const confirmedFor = useRef<string | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const [open, setOpen] = useState(false);
  const version = String(tender.sentOffer?.at ?? sentAt ?? '');
  const needed = Boolean(sentAt) && !tender.sentOfferUnlockedAt;
  return useMemo(
    () => ({
      run: (change) => {
        if (!needed || confirmedFor.current === version) {
          change();
          return;
        }
        pending.current = change;
        setOpen(true);
      },
      confirmed: () => confirmedFor.current === version && version !== '',
      dialog: (
        <AlertDialog
          open={open}
          onOpenChange={(next) => {
            if (next) return;
            pending.current = null;
            setOpen(false);
          }}
        >
          <AlertDialogContent data-testid="sent-offer-confirm">
            <AlertDialogHeader>
              <AlertDialogTitle>{text(locale, 'title', { date: day(tender.sentOffer?.at ?? sentAt ?? new Date(), locale) })}</AlertDialogTitle>
              <AlertDialogDescription>{text(locale, 'body')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel data-testid="sent-offer-cancel">{text(locale, 'cancel')}</AlertDialogCancel>
              <AlertDialogAction
                data-testid="sent-offer-change"
                onClick={() => {
                  confirmedFor.current = version;
                  const change = pending.current;
                  pending.current = null;
                  setOpen(false);
                  change?.();
                }}
              >
                {text(locale, 'confirm')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ),
    }),
    [locale, needed, open, sentAt, tender.sentOffer?.at, version],
  );
}

/** Price sent / current price / difference of every position changed since the offer was sent. */
export function SentOfferComparison({ tender, locale }: { tender: TenderDetail; locale: Locale }) {
  const sent = tender.sentOffer ?? null;
  const rows = tender.rows as PricingRow[];
  const changes = useMemo(() => (sent ? offerChanges(sent, rows) : []), [rows, sent]);
  if (!sent) return null;
  const pricing = computeTenderPricing(rows, (tender.zones ?? []) as TenderZone[], { adjustmentPercent: tender.pricing?.adjustmentPercent ?? 0, vatRate: tender.pricing?.vatRate ?? 17 });
  const difference = pricing.offerExclTax - sent.offerExclTax;
  if (changes.length === 0 && difference === 0) {
    return (
      <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm" data-testid="sent-offer-same">
        {text(locale, 'noChange', { date: day(sent.at, locale) })}
      </p>
    );
  }
  const signed = (cents: number) => `${cents > 0 ? '+' : ''}${formatEuros(cents)}`;
  const price = (cents: number | null) => (cents === null ? '–' : formatEuros(cents));
  return (
    <section className="space-y-2 rounded-md border border-amber-300 bg-amber-50/60 p-3 dark:bg-amber-950/30" data-testid="sent-offer-comparison">
      <h3 className="text-sm font-semibold">{text(locale, 'compareTitle', { date: day(sent.at, locale) })}</h3>
      <div className="max-h-56 overflow-auto">
        <table className="w-full text-xs tabular-nums">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 pr-2 font-medium">{text(locale, 'position')}</th>
              <th scope="col" className="py-1 pr-2 text-right font-medium">{text(locale, 'sent')}</th>
              <th scope="col" className="py-1 pr-2 text-right font-medium">{text(locale, 'current')}</th>
              <th scope="col" className="py-1 text-right font-medium">{text(locale, 'difference')}</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((change) => {
              const gap = change.currentTotalCents - change.sentTotalCents;
              return (
                <tr key={change.rowId} className="border-t align-top">
                  <td className="py-1 pr-2">
                    <span className="font-medium">{change.number ?? ''}</span> {change.description.slice(0, 40)}
                  </td>
                  <td className="py-1 pr-2 text-right">{change.state === 'added' ? '–' : price(change.sentUnitCents)}</td>
                  <td className="py-1 pr-2 text-right">{change.state === 'removed' ? text(locale, 'removed') : price(change.currentUnitCents)}</td>
                  <td className={cn('py-1 text-right font-medium', gap < 0 ? 'text-red-700 dark:text-red-300' : 'text-emerald-800 dark:text-emerald-200')}>{signed(gap)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t font-semibold">
              <td className="py-1 pr-2">{text(locale, 'totalCurrent')}</td>
              <td className="py-1 pr-2 text-right" data-testid="sent-offer-total-sent">{formatEuros(sent.offerExclTax)}</td>
              <td className="py-1 pr-2 text-right" data-testid="sent-offer-total-current">{formatEuros(pricing.offerExclTax)}</td>
              <td className="py-1 text-right">{signed(difference)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
