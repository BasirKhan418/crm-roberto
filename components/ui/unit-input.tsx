'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { ChevronDownIcon } from 'lucide-react';

import { listPlacement } from '@/components/materials/list-placement';
import { Input } from '@/components/ui/input';
import { useAuthMe } from '@/hooks/useAuthMe';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { usesVehicles } from '@/lib/industry/modules';
import { looksLikeQuantity, searchUnits } from '@/lib/units/catalog';
import { unitText } from '@/lib/units/display';
import { cn } from '@/lib/utils';

/**
 * Client report 27 Dec 2026 UX-19: a unit is chosen in the standard list (m², m³, ml, kg, tonne, pièce, heure, jour,
 * forfait…) by typing a few letters, or typed freely when the company has its own. « m2 » is written « m² » when the
 * field is left. The list is shown in the browser's top layer, like components/materials/SearchCombobox.tsx: a window
 * that scrolls never cuts it, and Escape closes the list before the window.
 */
export function UnitInput({
  id,
  value,
  onChange,
  onBlur,
  locale,
  maxLength = 30,
  placeholder,
  className,
  invalid,
  describedBy,
  ariaLabel,
  disabled,
  testId,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  locale: TranslationLocale;
  maxLength?: number;
  placeholder?: string;
  className?: string;
  invalid?: boolean;
  describedBy?: string;
  ariaLabel?: string;
  disabled?: boolean;
  testId?: string;
}) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typed = useRef(false);
  const { user } = useAuthMe();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const t = (key: string, vars?: Record<string, string>) => translate(locale, `purchasing.units.${key}`, vars);
  const options = searchUnits(value, locale === 'fr' ? 'fr' : 'en', usesVehicles(user) ? 'garage' : 'building');
  const activeIndex = active < options.length ? active : -1;
  const listShown = open && !disabled && options.length > 0;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!listShown || !list || typeof list.showPopover !== 'function') return;
    const place = () => {
      const field = rootRef.current?.getBoundingClientRect();
      if (!field) return;
      const view = window.visualViewport;
      const at = listPlacement(
        field,
        { top: view?.offsetTop ?? 0, left: view?.offsetLeft ?? 0, width: view?.width ?? window.innerWidth, height: view?.height ?? window.innerHeight },
        window.innerHeight
      );
      Object.assign(list.style, {
        position: 'fixed',
        margin: '0',
        right: 'auto',
        left: `${at.left}px`,
        width: `${at.width}px`,
        maxHeight: `${at.maxHeight}px`,
        top: 'top' in at ? `${at.top}px` : 'auto',
        bottom: 'bottom' in at ? `${at.bottom}px` : 'auto',
      });
    };
    if (!list.matches(':popover-open')) list.showPopover();
    place();
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
    };
  }, [listShown]);

  useEffect(() => {
    if (listShown && activeIndex >= 0) listRef.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, listShown]);

  function show() {
    if (disabled || open) return;
    setActive(-1);
    setOpen(true);
  }

  function pick(unit: string) {
    typed.current = false;
    onChange(unit);
    setOpen(false);
  }

  return (
    <div className="min-w-0">
      <div ref={rootRef} className="relative">
      <Input
        id={id}
        role="combobox"
        aria-expanded={listShown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={listShown && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        aria-describedby={[describedBy, looksLikeQuantity(value) ? `${listId}-hint` : null].filter(Boolean).join(' ') || undefined}
        autoComplete="off"
        autoCapitalize="none"
        className={cn('pr-8', className)}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder ?? t('search')}
        disabled={disabled}
        onChange={(event) => {
          typed.current = true;
          onChange(event.target.value);
          setActive(-1);
          setOpen(true);
        }}
        onClick={show}
        onFocus={show}
        onBlur={() => {
          setOpen(false);
          // « m2 » → « m² », « T » → « tonne »; only what was typed here, a stored unit is left alone.
          if (typed.current && unitText(value) !== value) onChange(unitText(value));
          typed.current = false;
          onBlur?.();
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (options.length === 0) return;
            event.preventDefault();
            if (!open) return show();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setActive((current) => (current < 0 ? (step > 0 ? 0 : options.length - 1) : (current + step + options.length) % options.length));
          } else if (event.key === 'Enter' && listShown && activeIndex >= 0) {
            event.preventDefault();
            pick(options[activeIndex]);
          }
        }}
        data-testid={testId}
      />
      <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      </div>
      {looksLikeQuantity(value) ? (
        <p id={`${listId}-hint`} className="mt-1 text-xs text-amber-800 dark:text-amber-200">
          {t('quantityTyped')}
        </p>
      ) : null}
      {listShown ? (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={t('list')}
          popover="manual"
          data-vaul-no-drag=""
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-y-auto overscroll-contain rounded-md border bg-popover p-1 text-left text-popover-foreground shadow-lg"
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.map((unit, index) => (
            <li
              key={unit}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={cn('cursor-pointer rounded px-2 py-2 text-sm', index === activeIndex ? 'bg-accent text-accent-foreground' : 'hover:bg-accent', unit === value.trim() && 'font-semibold')}
              onClick={(event) => {
                event.preventDefault();
                pick(unit);
              }}
              data-testid={testId ? `${testId}-option-${unit}` : undefined}
            >
              {unit}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
