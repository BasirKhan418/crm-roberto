'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { Loader2Icon } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import type { CatalogueHit } from '@/lib/catalogue/search';
import { formatEuros } from '@/lib/tenders/pricing';
import { cn } from '@/lib/utils';

const DEBOUNCE_MS = 250;

/**
 * Client spec 21 Dec 2026 §3.4 / §5.1: a description field that searches the catalogues as you type
 * (GET /api/catalogue/search): own catalogue and supplier catalogues, each hit with its badge (« Catalogue » or the
 * supplier's name + reference), unit and price when the caller may see it. Picking a hit fills the line; free text
 * stays possible (the typed text is the value).
 */
export function CatalogueSearchInput({
  id,
  value,
  onChange,
  onPick,
  locale,
  placeholder,
  className,
  maxLength = 4000,
  testId,
  'aria-invalid': invalid,
}: {
  id?: string;
  value: string;
  onChange: (text: string) => void;
  onPick: (hit: CatalogueHit) => void;
  locale: TranslationLocale;
  placeholder?: string;
  className?: string;
  maxLength?: number;
  testId?: string;
  'aria-invalid'?: boolean;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `catalogueSearch.${key}`, vars);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<CatalogueHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useRef(false);

  useEffect(() => {
    if (!typed.current) return;
    const q = value.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/catalogue/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        const body = (await response.json().catch(() => null)) as { data?: { items?: CatalogueHit[] } } | null;
        setHits(response.ok ? (body?.data?.items ?? []) : []);
        setActive(-1);
      } catch {
        /* aborted or offline: keep free text */
      } finally {
        setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [value]);

  function pick(hit: CatalogueHit) {
    typed.current = false;
    setOpen(false);
    setHits([]);
    onPick(hit);
  }

  const showList = open && value.trim().length >= 2 && (loading || hits.length > 0);

  return (
    <div className="relative">
      <Input
        id={id}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder ?? t('placeholder')}
        autoComplete="off"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid}
        className={className}
        data-testid={testId}
        onChange={(event) => {
          typed.current = true;
          setOpen(true);
          onChange(event.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => {
          if (!showList || hits.length === 0) return;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive((index) => Math.min(hits.length - 1, index + 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((index) => Math.max(0, index - 1));
          } else if (event.key === 'Enter' && active >= 0) {
            event.preventDefault();
            pick(hits[active]);
          } else if (event.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {showList ? (
        <ul id={listId} role="listbox" className="absolute top-full z-50 mt-1 max-h-72 w-full min-w-[18rem] overflow-auto rounded-md border bg-popover p-1 text-sm shadow-md" data-testid={testId ? `${testId}-results` : undefined}>
          {loading && hits.length === 0 ? (
            <li className="flex items-center gap-2 px-2 py-2 text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              {t('searching')}
            </li>
          ) : null}
          {hits.map((hit, index) => (
            <li
              key={`${hit.source}-${hit.id}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={cn('cursor-pointer rounded px-2 py-1.5', index === active ? 'bg-accent' : 'hover:bg-accent')}
              onMouseDown={(event) => {
                event.preventDefault();
                pick(hit);
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 font-medium break-words">{hit.name}</span>
                {hit.unitPriceExclTax !== null ? <span className="shrink-0 tabular-nums">{formatEuros(hit.unitPriceExclTax)}</span> : null}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <span className={cn('rounded px-1.5 py-0.5 font-medium', hit.source === 'supplier' ? 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100' : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100')}>
                  {hit.source === 'supplier' ? (hit.supplierName ?? t('supplier')) : t('ownCatalogue')}
                </span>
                {hit.reference ? <span>{t('reference', { reference: hit.reference })}</span> : null}
                {hit.unit ? <span>{hit.unit}</span> : null}
                {hit.source === 'supplier' && typeof hit.purchasePriceExclTax === 'number' ? (
                  <span className="tabular-nums" data-testid={testId ? `${testId}-purchase-hint` : undefined}>
                    {t('purchaseHint', { price: formatEuros(hit.purchasePriceExclTax) })}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
