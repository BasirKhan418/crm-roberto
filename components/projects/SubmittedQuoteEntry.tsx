'use client';

/**
 * M04/F4 (M04-D23): the "Submitted quote" of a project created from a quote, shown in the project's Documents tab
 * as a link to the quote itself (rendered only for callers with quotes:view). It is not a stored PDF document, so
 * documents:view alone (field staff) never reaches the prices.
 */
import Link from 'next/link';

import { FileCheck2Icon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Badge } from '@/components/ui/badge';
import { translate } from '@/lib/i18n/messages';

export type SubmittedQuote = { _id: string; quoteNumber: string | null };

export function SubmittedQuoteEntry({ quote }: { quote: SubmittedQuote }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `quoteProject.ui.${key}`, vars);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border bg-card p-3" data-testid="project-submitted-quote">
      <FileCheck2Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <Link href={`/quotes/${quote._id}`} className="font-medium text-primary hover:underline" data-testid="project-submitted-quote-link">
          {t('submittedQuote', { number: quote.quoteNumber ?? '' })}
        </Link>
        <p className="text-xs text-muted-foreground">{t('submittedQuoteHint')}</p>
      </div>
      <Badge variant="secondary">{t('submittedQuoteBadge')}</Badge>
    </div>
  );
}
