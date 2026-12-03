import { Badge } from '@/components/ui/badge';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

const KIND_STYLES: Record<string, string> = {
  standard: 'border-slate-300 bg-slate-50 text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100',
  advance: 'border-violet-300 bg-violet-50 text-violet-900 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-100',
  progress: 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-700 dark:bg-sky-950 dark:text-sky-100',
  final: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100',
  credit_note: 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700 dark:bg-rose-950 dark:text-rose-100',
};

/**
 * M07/F3: invoice kind badge (Invoice / Advance invoice / Progress invoice / Final invoice / Credit note) — text, never
 * colour only. Used by the project Billing tab, the invoice detail page and the accountant portal sales page.
 */
export function InvoiceKindBadge({ kind, locale, testId, className }: { kind: string | null | undefined; locale: TranslationLocale; testId?: string; className?: string }) {
  const known = kind && kind in KIND_STYLES ? kind : 'standard';
  return (
    <Badge variant="outline" className={cn('h-auto whitespace-normal', KIND_STYLES[known], className)} data-testid={testId} data-kind={known}>
      {translate(locale, `billing.kind.${known}`)}
    </Badge>
  );
}
