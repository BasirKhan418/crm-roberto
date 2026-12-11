'use client';

import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';

import { CheckIcon, Loader2Icon, SearchIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { noAutofill } from '@/lib/no-autofill';

export type ComboboxOption = { id: string; label: string; hint?: string };

/**
 * M06/F1–F2: accessible search combobox (WAI-ARIA combobox + listbox): type to search (the parent fetches with
 * `query`), arrow keys move, Enter picks, Escape closes. The selected option is shown as a removable chip.
 * `footer` renders below the options (e.g. "Create material …" inline create).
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
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const activeIndex = options.length === 0 ? -1 : Math.min(active, options.length - 1);

  function pick(option: ComboboxOption) {
    onSelect(option);
    onQueryChange('');
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((value) => (options.length === 0 ? 0 : (Math.min(value, options.length - 1) + 1) % options.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActive((value) => (options.length === 0 ? 0 : (Math.min(value, options.length - 1) - 1 + options.length) % options.length));
    } else if (event.key === 'Enter') {
      if (open && activeIndex >= 0) {
        event.preventDefault();
        pick(options[activeIndex]);
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  if (selected) {
    return (
      <div className="flex min-h-10 items-center gap-2 rounded-md border bg-background px-3 py-1 text-sm" data-testid={testId ? `${testId}-selected` : undefined}>
        <CheckIcon className="size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden />
        {/* Read-only field: keeps the caption's <Label htmlFor> pointing at a labelable element. */}
        <input
          id={inputId}
          readOnly
          value={selected.label}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-sm outline-none focus-visible:underline"
        />
        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={clearLabel} onClick={() => onSelect(null)}>
          <XIcon className="size-4" aria-hidden />
        </Button>
      </div>
    );
  }

  return (
    <div className="relative">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        id={inputId}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        {...noAutofill('records')}
        className="h-10 pl-9"
        value={query}
        placeholder={placeholder}
        maxLength={100}
        onChange={(event) => {
          onQueryChange(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
        data-testid={testId}
      />
      {open ? (
        <div className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-md border bg-popover p-1 shadow-lg">
          <ul id={listId} role="listbox" className="space-y-0.5">
            {options.map((option, index) => (
              <li
                key={option.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                className={cn('cursor-pointer rounded px-2 py-2 text-sm', index === activeIndex ? 'bg-accent text-accent-foreground' : 'hover:bg-accent')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(option)}
                data-testid={testId ? `${testId}-option-${option.id}` : undefined}
              >
                <span className="block truncate">{option.label}</span>
                {option.hint ? <span className="block truncate text-xs text-muted-foreground">{option.hint}</span> : null}
              </li>
            ))}
          </ul>
          {options.length === 0 ? (
            <p className="flex items-center gap-2 px-2 py-2 text-sm text-muted-foreground">
              {loading ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {emptyText}
            </p>
          ) : null}
          {footer ? (
            <div className="border-t pt-1" onMouseDown={(event) => event.preventDefault()}>
              {footer}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
