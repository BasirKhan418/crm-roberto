'use client';

import { useState } from 'react';

import { Columns2Icon, FileTextIcon, TableIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

export type TenderView = 'document' | 'split' | 'table';

const KEY = 'roby-tender-view';
const VIEWS = [
  { value: 'document', Icon: FileTextIcon },
  { value: 'split', Icon: Columns2Icon },
  { value: 'table', Icon: TableIcon },
] as const;

function stored(): TenderView {
  try {
    const value = window.localStorage.getItem(KEY);
    return VIEWS.some((view) => view.value === value) ? (value as TenderView) : 'split';
  } catch {
    return 'split';
  }
}

/** The view of the pricing screen on a computer, kept for the next tender. */
export function useTenderView(): [TenderView, (view: TenderView) => void] {
  // The workspace is only drawn once the tender is loaded, in the browser.
  const [view, setView] = useState<TenderView>(() => (typeof window === 'undefined' ? 'split' : stored()));
  return [
    view,
    (next) => {
      setView(next);
      try {
        window.localStorage.setItem(KEY, next);
      } catch {
        // Private browsing: the choice lasts as long as the page.
      }
    },
  ];
}

/** Side by side, a page only gets a third of a laptop screen: the document, or the table, can take the whole width. */
export function TenderViewSwitch({ view, onView, t }: { view: TenderView; onView: (view: TenderView) => void; t: (key: string) => string }) {
  return (
    <div role="group" aria-label={t('view')} className="flex w-fit gap-1 self-end rounded-lg border bg-card p-1">
      {VIEWS.map(({ value, Icon }) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          className={cn('inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring', view === value ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-muted')}
          onClick={() => onView(value)}
          data-testid={`respond-view-${value}`}
        >
          <Icon className="size-4" aria-hidden />
          {t(`views.${value}`)}
        </button>
      ))}
    </div>
  );
}
