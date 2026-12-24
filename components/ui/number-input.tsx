'use client';

/**
 * Client report 24 Dec 2026 P1-12 — the numeric field of the CRM for a value kept as a number.
 *  - 0 is only a grey hint: the field is empty (`showZero` where 0 is a real choice, such as VAT 0 %);
 *  - an empty field gives null, which the caller counts as 0 (`emptyValue` puts a value back when leaving instead);
 *  - its content is selected when it is reached, so typing « 5 » gives 5;
 *  - « , » or « . »; the text stays as typed until the field is left, then it is formatted (`fixed`: always `decimals`
 *    decimals, « 18,50 »).
 * Values that cannot be read or are outside [min, max] turn the field red and are not kept.
 */
import * as React from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { Input } from '@/components/ui/input';

type NumberInputProps = Omit<React.ComponentProps<'input'>, 'value' | 'defaultValue' | 'onChange' | 'type' | 'min' | 'max' | 'inputMode'> & {
  value: number | null | undefined;
  onValueChange: (value: number | null) => void;
  /** Most decimals accepted (default 0: whole numbers). */
  decimals?: number;
  /** Always print `decimals` decimals. */
  fixed?: boolean;
  min?: number;
  max?: number;
  showZero?: boolean;
  /** What an emptied field becomes when it is left. Unset: it stays empty (null). */
  emptyValue?: number;
};

/** The typed text as a number; null = empty; undefined = not a number (or too many decimals). */
export function parseNumberText(text: string, decimals: number, allowNegative: boolean): number | null | undefined {
  const compact = text.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (compact === '') return null;
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(compact)) return undefined;
  if (compact.startsWith('-') && !allowNegative) return undefined;
  if ((compact.split('.')[1] ?? '').length > decimals) return undefined;
  const value = Number(compact);
  return Number.isFinite(value) ? value : undefined;
}

export function numberText(value: number | null | undefined, options: { decimals: number; fixed?: boolean; showZero?: boolean; locale: string }): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  if (value === 0 && !options.showZero) return '';
  const text = options.fixed ? value.toFixed(options.decimals) : String(Number(value.toFixed(options.decimals)));
  return options.locale === 'fr' ? text.replace('.', ',') : text;
}

export function NumberInput({ value, onValueChange, decimals = 0, fixed = false, min = 0, max, showZero = false, emptyValue, placeholder, onFocus, onBlur, ...props }: NumberInputProps) {
  const { locale } = useLocale();
  const [draft, setDraft] = React.useState<string | null>(null);
  const text = draft ?? numberText(value, { decimals, fixed, showZero, locale });
  const inRange = (parsed: number) => parsed >= min && (max === undefined || parsed <= max);
  const parsed = draft === null ? null : parseNumberText(draft, decimals, min < 0);
  const invalid = draft !== null && draft !== '-' && (parsed === undefined || (parsed !== null && !inRange(parsed)));

  return (
    <Input
      autoComplete="off"
      aria-invalid={invalid || undefined}
      {...props}
      type="text"
      inputMode={decimals > 0 || min < 0 ? 'decimal' : 'numeric'}
      placeholder={placeholder ?? numberText(0, { decimals, fixed, showZero: true, locale })}
      value={text}
      onFocus={(event) => {
        setDraft(text);
        onFocus?.(event);
      }}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        const read = parseNumberText(next, decimals, min < 0);
        if (read === null) {
          if (emptyValue === undefined) onValueChange(null);
        } else if (read !== undefined && inRange(read)) onValueChange(read);
      }}
      onBlur={(event) => {
        // Above the limit: the field shows the limit, it never goes back to the old value without a word.
        if (typeof parsed === 'number' && max !== undefined && parsed > max) onValueChange(max);
        if (draft !== null && draft.trim() === '' && emptyValue !== undefined && value !== emptyValue) onValueChange(emptyValue);
        setDraft(null);
        onBlur?.(event);
      }}
    />
  );
}
