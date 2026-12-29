import { BookOpenIcon, PencilLineIcon } from 'lucide-react';

import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { cn } from '@/lib/utils';

/** Client report 27 Dec 2026 UX-25: an article of a catalogue (or of the stock), or a text typed freely. */
export function ItemOrigin({ catalogue, title, locale, testId }: { catalogue: boolean; title?: string | null; locale: TranslationLocale; testId?: string }) {
  const Icon = catalogue ? BookOpenIcon : PencilLineIcon;
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 align-middle text-xs font-medium',
        catalogue ? 'border-emerald-600/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100' : 'border-slate-400/50 bg-muted text-muted-foreground',
      )}
      title={title ?? undefined}
      data-origin={catalogue ? 'catalogue' : 'free'}
      data-testid={testId}
    >
      <Icon className="size-3 shrink-0" aria-hidden />
      {translate(locale, catalogue ? 'purchasing.requests.catalogueItem' : 'purchasing.requests.freeItem')}
    </span>
  );
}
