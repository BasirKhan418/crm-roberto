'use client';
/**
 * Country list for address forms (test report v3 I8), shared by the chantier, client and company profile forms.
 * `mode="code"` stores the ISO code (projects: "LU"); `mode="name"` stores the name in the user's language (clients
 * and the company profile, whose address is printed as typed). A stored value the list does not know stays selectable,
 * so nothing is lost when an older free-text value is opened.
 */
import { useMemo } from 'react';

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { countryCodeOf, countryName, countryOptions } from '@/lib/countries';

const NONE = '__none__';
const CURRENT = '__current__';

export function CountrySelect({
  id,
  value,
  onChange,
  locale,
  mode = 'code',
  disabled,
  allowEmpty = true,
  testId,
  invalid,
}: {
  id?: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
  locale: 'en' | 'fr';
  mode?: 'code' | 'name';
  disabled?: boolean;
  allowEmpty?: boolean;
  testId?: string;
  invalid?: boolean;
}) {
  const options = useMemo(() => countryOptions(locale), [locale]);
  const stored = (value ?? '').trim();
  const code = countryCodeOf(stored);
  const selected = !stored ? NONE : code ?? CURRENT;

  const change = (next: string) => {
    if (next === NONE) return onChange('');
    if (next === CURRENT) return onChange(stored);
    onChange(mode === 'code' ? next : countryName(next, locale));
  };

  return (
    <Select value={selected} onValueChange={change} disabled={disabled}>
      <SelectTrigger id={id} className="h-9 w-full" data-testid={testId} aria-invalid={invalid || undefined}>
        <SelectValue placeholder="—" />
      </SelectTrigger>
      <SelectContent className="max-h-72">
        {allowEmpty || !stored ? <SelectItem value={NONE}>—</SelectItem> : null}
        {stored && !code ? <SelectItem value={CURRENT}>{stored}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.code} value={option.code} data-testid={testId ? `${testId}-${option.code}` : undefined}>
            {option.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
