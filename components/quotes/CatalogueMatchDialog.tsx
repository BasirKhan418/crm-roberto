'use client';

/**
 * M04/F3: "Apply catalogue prices". Loads the company catalogue, lists every item line whose description matches a
 * catalogue item name (M04-D33) with its current and catalogue price, and applies them only after confirmation.
 */
import { useEffect, useMemo, useState } from 'react';

import { toast } from 'sonner';

import type { QuoteLineItem } from '@/components/quotes/LineItemRow';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { translate } from '@/lib/i18n/messages';
import { applyCatalogueMatches, matchCatalogueLines, type CatalogueOption } from '@/lib/quotes/structured-editor';
import { localizeServerMessage } from "@/lib/i18n/client-locale";

/** The catalogue list route caps `limit` at 100; 20 pages = 2,000 items is far above any pilot catalogue. */
const PAGE_LIMIT = 100;
const MAX_PAGES = 20;

type CataloguePage = { success?: boolean; message?: string; data?: CatalogueOption[]; pagination?: { totalPages?: number } };

async function loadWholeCatalogue(signal: AbortSignal): Promise<CatalogueOption[]> {
  const items: CatalogueOption[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await fetch(`/api/catalogue?page=${page}&limit=${PAGE_LIMIT}&sortBy=name&sortOrder=asc`, { cache: 'no-store', signal });
    const payload = (await response.json()) as CataloguePage;
    if (!response.ok || !payload.success) throw new Error(localizeServerMessage(payload.message || 'catalogue'));
    items.push(...(payload.data ?? []));
    const totalPages = payload.pagination?.totalPages ?? 1;
    if (page >= totalPages) break;
  }
  return items;
}

interface CatalogueMatchDialogProps {
  lineItems: QuoteLineItem[];
  onClose: () => void;
  onApply: (next: QuoteLineItem[]) => void;
}

export default function CatalogueMatchDialog({ lineItems, onClose, onApply }: CatalogueMatchDialogProps) {
  const { locale } = useLocale();
  const s = (key: string, values?: Record<string, string | number>) => translate(locale, `quoteStructure.catalogue.${key}`, values);
  const [catalogue, setCatalogue] = useState<CatalogueOption[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    loadWholeCatalogue(controller.signal)
      .then((items) => setCatalogue(items))
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  const matches = useMemo(() => (catalogue ? matchCatalogueLines(lineItems, catalogue) : []), [catalogue, lineItems]);
  const priceLocale = locale === 'fr' ? 'fr-FR' : 'en-GB';

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-2xl" data-testid="quote-catalogue-dialog">
        <DialogHeader>
          <DialogTitle>{s('title')}</DialogTitle>
          <DialogDescription>{s('description')}</DialogDescription>
        </DialogHeader>

        {failed ? <ErrorMessage message={s('loadFailed')} /> : null}
        {!failed && catalogue === null ? <p className="py-4 text-sm text-muted-foreground" role="status">{s('loading')}</p> : null}
        {catalogue !== null && matches.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground" data-testid="quote-catalogue-none">{s('none')}</p>
        ) : null}

        {matches.length > 0 ? (
          <div className="max-h-[50vh] overflow-auto rounded-md border border-border/70">
            <table className="min-w-full text-sm">
              <thead className="bg-secondary/30 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-medium">{s('line')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{s('current')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{s('catalogue')}</th>
                </tr>
              </thead>
              <tbody>
                {matches.map((match) => {
                  const line = lineItems[match.index];
                  return (
                    <tr key={match.index} className="border-t border-border/60" data-testid={`quote-catalogue-match-${match.index}`}>
                      <td className="px-3 py-2">
                        <span className="mr-2 text-muted-foreground">{line.number?.trim() || match.index + 1}</span>
                        {line.name}
                      </td>
                      <td className="px-3 py-2 text-right"><PriceDisplay cents={match.currentCents} locale={priceLocale} /></td>
                      <td className="px-3 py-2 text-right font-semibold"><PriceDisplay cents={match.catalogueCents} locale={priceLocale} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{s('cancel')}</Button>
          <Button
            type="button"
            data-testid="quote-catalogue-apply"
            disabled={matches.length === 0}
            onClick={() => {
              onApply(applyCatalogueMatches(lineItems, matches));
              toast.success(s('applied', { count: matches.length }));
            }}
          >
            {s('apply', { count: matches.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
