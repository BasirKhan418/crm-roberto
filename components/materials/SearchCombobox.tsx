'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { CheckIcon, Loader2Icon, SearchIcon, XIcon } from 'lucide-react';

import { listPlacement } from '@/components/materials/list-placement';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { noAutofill } from '@/lib/no-autofill';

export type ComboboxOption = { id: string; label: string; hint?: string };

/**
 * M06/F1–F2: accessible search combobox (WAI-ARIA combobox + listbox): type to search (the parent fetches with
 * `query`), arrow keys move, Enter picks, Escape closes. The selected option is shown as a removable chip.
 * `footer` renders below the options (e.g. "Create material …" inline create).
 *
 * Client report 28 Dec 2026 UX-24 (used instead of the long native lists):
 *  - the list is shown in the browser's top layer (popover), so a scrolling window, a card or a drawer never cuts it,
 *    and it stays part of the window (focus, scrolling and clicks keep working inside a Dialog / Sheet / Drawer);
 *  - a chosen record can be replaced directly: click it, press ↓ or type; it is kept until another one is picked;
 *  - Escape closes the list first, not the window around it.
 */
export function SearchCombobox({
  inputId,
  query,
  onQueryChange,
  options,
  loading,
  selected,
  onSelect,
  placeholder,
  emptyText,
  clearLabel,
  footer,
  invalid,
  describedBy,
  testId,
  ariaLabel,
  disabled,
  required,
  selectionOnly,
  onOpen,
  className,
}: {
  inputId: string;
  query: string;
  onQueryChange: (query: string) => void;
  options: readonly ComboboxOption[];
  loading?: boolean;
  selected: ComboboxOption | null;
  onSelect: (option: ComboboxOption | null) => void;
  placeholder?: string;
  emptyText: string;
  clearLabel: string;
  footer?: ReactNode;
  invalid?: boolean;
  describedBy?: string;
  testId?: string;
  /** Without a visible <Label htmlFor>. */
  ariaLabel?: string;
  disabled?: boolean;
  required?: boolean;
  /** The typed text is only a search: it is emptied when the field is left without a choice. */
  selectionOnly?: boolean;
  /** The list was opened (a selector loads its records only then). */
  onOpen?: () => void;
  className?: string;
}) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const focusField = useRef(false);
  /** The next focus is only the chip's removal: the list stays closed. */
  const quietFocus = useRef(false);
  const leaving = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [active, setActive] = useState(0);
  const activeIndex = options.length === 0 ? -1 : Math.min(active, options.length - 1);
  const searching = !selected || changing;
  const listShown = open && searching && !disabled;

  function show() {
    if (disabled) return;
    if (!open) {
      setActive(0);
      onOpen?.();
    }
    setOpen(true);
  }

  /** Back to the chosen record (or to the empty field). */
  const close = useCallback(() => {
    setOpen(false);
    setChanging(false);
  }, []);

  function pick(option: ComboboxOption) {
    focusField.current = true;
    onSelect(option);
    onQueryChange('');
    close();
  }

  function replace(text = '') {
    if (disabled) return;
    focusField.current = true;
    onQueryChange(text);
    setChanging(true);
    show();
  }

  // The chip and the search field replace each other: the focus follows.
  useEffect(() => {
    if (!focusField.current) return;
    focusField.current = false;
    inputRef.current?.focus();
  });
  useEffect(
    () => () => {
      if (leaving.current) window.clearTimeout(leaving.current);
    },
    []
  );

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
    // Before the window around it (Radix listens on the document): Escape closes the list, not the window.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      focusField.current = true;
      close();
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
  }, [listShown, close]);

  // The option reached with the arrows stays visible in the list.
  useEffect(() => {
    const list = listRef.current;
    const option = listShown && activeIndex >= 0 ? list?.querySelector<HTMLElement>(`[role="option"]:nth-child(${activeIndex + 1})`) : null;
    if (!list || !option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = activeIndex === 0 ? 0 : option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }, [activeIndex, listShown]);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        show();
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((value) => (options.length === 0 ? 0 : (Math.min(value, options.length - 1) + step + options.length) % options.length));
    } else if (event.key === 'Enter') {
      if (open && activeIndex >= 0) {
        event.preventDefault();
        pick(options[activeIndex]);
      } else if (open && selectionOnly && query) {
        // Nothing matches yet (or the search is still running): Enter does not submit the form around the field.
        event.preventDefault();
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  function onChipKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      replace();
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      clear();
    } else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      replace(event.key);
    }
  }

  function clear() {
    focusField.current = true;
    quietFocus.current = true;
    onSelect(null);
  }

  return (
    // `data-guard-value`: what the unsaved-changes guard of a window compares (window-guard.tsx).
    <div ref={rootRef} className={cn('relative min-w-0', className)} data-guard-value={selected?.id ?? ''}>
      {!searching && selected ? (
        <div
          className={cn('flex min-h-10 items-center gap-2 rounded-md border bg-background px-3 py-1 text-sm', disabled && 'opacity-60')}
          data-testid={testId ? `${testId}-selected` : undefined}
        >
          <CheckIcon className="size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden />
          {/* Read-only field: keeps the caption's <Label htmlFor> pointing at a labelable element. */}
          <input
            ref={inputRef}
            id={inputId}
            readOnly
            disabled={disabled}
            value={selected.label}
            title={selected.label}
            aria-label={ariaLabel}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            className="min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent p-0 text-sm text-foreground outline-none focus-visible:underline"
            onClick={() => replace()}
            onKeyDown={onChipKeyDown}
          />
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={clearLabel} disabled={disabled} onClick={clear}>
            <XIcon className="size-4" aria-hidden />
          </Button>
        </div>
      ) : (
        <>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            ref={inputRef}
            id={inputId}
            role="combobox"
            aria-expanded={listShown}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={listShown && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
            aria-label={ariaLabel}
            aria-required={required || undefined}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            {...noAutofill('records')}
            {...(selectionOnly ? { 'data-guard-ignore': '' } : {})}
            className="h-10 pl-9"
            value={query}
            placeholder={selected && changing ? selected.label : placeholder}
            maxLength={100}
            disabled={disabled}
            onChange={(event) => {
              onQueryChange(event.target.value);
              show();
              setActive(0);
            }}
            onClick={() => show()}
            onFocus={() => {
              if (leaving.current) window.clearTimeout(leaving.current);
              const quiet = quietFocus.current;
              quietFocus.current = false;
              // A selector that is the first field of a window does not open by itself: a click, ↓ or a letter does.
              if (!selectionOnly && !quiet) show();
            }}
            onBlur={() => {
              leaving.current = window.setTimeout(() => {
                close();
                if (selectionOnly || changing) onQueryChange('');
              }, 150);
            }}
            onKeyDown={onKeyDown}
            data-testid={testId}
          />
        </>
      )}
      {listShown ? (
        <div
          ref={listRef}
          popover="manual"
          data-vaul-no-drag=""
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-y-auto overscroll-contain rounded-md border bg-popover p-1 text-left text-popover-foreground shadow-lg"
          // The field keeps the focus while the list is used (its scroll bar included).
          onMouseDown={(event) => event.preventDefault()}
        >
          <ul id={listId} role="listbox" className="space-y-0.5">
            {options.map((option, index) => (
              <li
                key={option.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                className={cn('cursor-pointer rounded px-2 py-2 text-sm', index === activeIndex ? 'bg-accent text-accent-foreground' : 'hover:bg-accent')}
                onClick={(event) => {
                  // Inside a <label>, the click would also reach the field and open the list again.
                  event.preventDefault();
                  pick(option);
                }}
                data-testid={testId ? `${testId}-option-${option.id}` : undefined}
              >
                <span className="block truncate">{option.label}</span>
                {option.hint ? <span className="block truncate text-xs text-muted-foreground">{option.hint}</span> : null}
              </li>
            ))}
          </ul>
          {options.length === 0 ? (
            <p className="flex items-center gap-2 px-2 py-2 text-sm text-muted-foreground" role="status">
              {loading ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {emptyText}
            </p>
          ) : null}
          {footer ? <div className="border-t pt-1">{footer}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
