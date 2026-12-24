'use client';

import { useCallback, useState, type CSSProperties } from 'react';

import { formatCentsInput, formatDecimalInput, parseEuroInputToCents, parseQuantityInput } from '@/lib/tenders/review-editor';
import { selectOnReach } from '@/components/ui/numeric-select';
import { cn } from '@/lib/utils';

type Locale = 'en' | 'fr';

/**
 * Client spec 21 Dec 2026 §2.4: an amount typed in euros (« 24,50 ») and kept in cents. The text stays as typed while
 * the field has the focus; it is read on blur / Enter (an invalid amount turns the field red and is not kept).
 */
export function MoneyInput({
  value,
  onCommit,
  locale,
  label,
  className,
  style,
  disabled,
  testId,
  onFocus,
}: {
  value: number | null;
  onCommit: (cents: number | null) => void;
  locale: Locale;
  label: string;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  testId?: string;
  onFocus?: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? formatCentsInput(value, locale);
  const parsed = draft === null ? value : parseEuroInputToCents(draft);
  const invalid = parsed === undefined;

  function commit() {
    if (draft === null) return;
    const cents = parseEuroInputToCents(draft);
    if (cents === undefined) return;
    setDraft(null);
    if (cents !== value) onCommit(cents);
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-label={label}
      aria-invalid={invalid || undefined}
      disabled={disabled}
      value={text}
      data-testid={testId}
      style={style}
      className={cn(
        'w-full rounded-md border bg-background px-2 text-right tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring',
        invalid && 'border-rose-500 bg-rose-50 dark:bg-rose-950/40',
        className
      )}
      {...selectOnReach({ onFocus })}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        }
        if (event.key === 'Escape') setDraft(null);
      }}
    />
  );
}

/** A quantity (3 decimals at most), same behaviour as MoneyInput. */
export function QuantityInput({
  value,
  onCommit,
  locale,
  label,
  className,
  disabled,
  testId,
}: {
  value: number | null;
  onCommit: (quantity: number | null) => void;
  locale: Locale;
  label: string;
  className?: string;
  disabled?: boolean;
  testId?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? formatDecimalInput(value, locale, 3);
  const invalid = draft !== null && parseQuantityInput(draft) === undefined;

  function commit() {
    if (draft === null) return;
    const quantity = parseQuantityInput(draft);
    if (quantity === undefined) return;
    setDraft(null);
    if (quantity !== value) onCommit(quantity);
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-label={label}
      aria-invalid={invalid || undefined}
      disabled={disabled}
      value={text}
      data-testid={testId}
      className={cn(
        'w-full rounded-md border bg-background px-2 text-right tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring',
        invalid && 'border-rose-500 bg-rose-50 dark:bg-rose-950/40',
        className
      )}
      {...selectOnReach({})}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        }
        if (event.key === 'Escape') setDraft(null);
      }}
    />
  );
}

/** Free text committed on blur / Enter (proposed product, zone text). */
export function TextCommitInput({
  value,
  onCommit,
  label,
  placeholder,
  className,
  style,
  disabled,
  maxLength = 300,
  testId,
  onFocus,
  autoFocusSelect = false,
}: {
  value: string | null;
  onCommit: (text: string | null) => void;
  label: string;
  placeholder?: string;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  maxLength?: number;
  testId?: string;
  onFocus?: () => void;
  /** Focus on mount with the text selected, so typing replaces a default label (new special line). */
  autoFocusSelect?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value ?? '';
  const selectOnMount = useCallback(
    (node: HTMLInputElement | null) => {
      if (!node || !autoFocusSelect) return;
      node.focus();
      node.select();
    },
    // Only on mount: a re-render must not steal the focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function commit() {
    if (draft === null) return;
    const next = draft.trim() || null;
    setDraft(null);
    if (next !== (value ?? null)) onCommit(next);
  }

  return (
    <input
      ref={selectOnMount}
      type="text"
      autoComplete="off"
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      maxLength={maxLength}
      value={text}
      data-testid={testId}
      data-autofocus-select={autoFocusSelect ? 'true' : undefined}
      style={style}
      className={cn('w-full rounded-md border bg-background px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
      onFocus={onFocus}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        }
        if (event.key === 'Escape') setDraft(null);
      }}
    />
  );
}

const DECIMAL_DRAFT = /^-?\d*(?:[.,]\d*)?$/;

/**
 * Decimal field (percent, VAT rate) that keeps what is being typed: a controlled `type="number"` turns a lone « - »
 * into 0, so a discount could not be typed (browser re-test 22 Dec). Accepts « , » or « . »; values outside
 * [min, max] are not committed.
 */
export function DecimalDraftInput({
  id,
  value,
  onValueChange,
  min,
  max,
  allowNegative = false,
  locale,
  className,
  disabled,
}: {
  id?: string;
  value: number;
  onValueChange: (value: number) => void;
  min: number;
  max: number;
  allowNegative?: boolean;
  locale: Locale;
  className?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // Client report 24 Dec 2026 P1-12: 0 is the grey hint of the field.
  const shown = draft ?? (value === 0 ? '' : locale === 'fr' ? String(value).replace('.', ',') : String(value));

  return (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      disabled={disabled}
      value={shown}
      placeholder="0"
      {...selectOnReach({})}
      className={cn('rounded-md border bg-background px-2 text-right tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50', className)}
      onChange={(event) => {
        const next = event.target.value.trim();
        if (!DECIMAL_DRAFT.test(next) || (!allowNegative && next.startsWith('-'))) return;
        setDraft(next);
        if (next === '') onValueChange(0);
        if (next === '' || next === '-') return;
        const parsed = Number(next.replace(',', '.'));
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) onValueChange(parsed);
      }}
      onBlur={() => {
        if (draft !== null && (draft === '' || draft === '-')) onValueChange(0);
        setDraft(null);
      }}
    />
  );
}
