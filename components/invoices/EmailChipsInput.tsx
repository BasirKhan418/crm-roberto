'use client';

import { useState, type KeyboardEvent } from 'react';

import { XIcon } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { addEmailChips } from '@/lib/construction/billing-ui';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';

/**
 * M07/F3: multi-email "chips" input (invoice wizard recipients / cc, SendInvoiceModal). Enter, comma, semicolon or
 * leaving the field turns the typed text into chips (lower-cased, de-duplicated, ≤ 10); invalid addresses stay in the
 * field with an error. Backspace on an empty field removes the last chip. Each chip has a labelled remove button.
 */
export function EmailChipsInput({
  id,
  label,
  hint,
  value,
  onChange,
  locale,
  disabled,
  testId,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string[];
  onChange: (next: string[]) => void;
  locale: TranslationLocale;
  disabled?: boolean;
  testId?: string;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `billing.ui.issue.${key}`, vars);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  function commit(raw: string): void {
    if (!raw.trim()) {
      setError(null);
      return;
    }
    const result = addEmailChips(value, raw);
    if (result.chips.length !== value.length) onChange(result.chips);
    setText(result.invalid.join(', '));
    setError(result.invalid.length > 0 ? t('invalidEmails', { emails: result.invalid.join(', ') }) : result.overflow ? t('tooMany') : null);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
      if (!text.trim()) {
        if (event.key === 'Enter') event.preventDefault();
        return;
      }
      event.preventDefault();
      commit(text);
    } else if (event.key === 'Backspace' && text === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  }

  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className="space-y-1.5" data-testid={testId}>
      <Label htmlFor={id}>{label}</Label>
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring">
        {value.length > 0 ? (
        <ul className="flex max-w-full flex-wrap items-center gap-1.5" aria-label={label}>
          {value.map((email) => (
            <li key={email} className="flex max-w-full items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs text-foreground" data-testid={`${testId ?? id}-chip`}>
              <span className="truncate">{email}</span>
              <button
                type="button"
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-background focus-visible:outline-2 focus-visible:outline-ring"
                aria-label={t('chipRemove', { email })}
                onClick={() => onChange(value.filter((entry) => entry !== email))}
                disabled={disabled}
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        ) : null}
        <Input
          id={id}
          type="text"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="h-8 min-w-40 flex-1 border-0 px-1 shadow-none focus-visible:ring-0"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => commit(text)}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text');
            if (/[\s,;]/.test(pasted.trim())) {
              event.preventDefault();
              commit(`${text} ${pasted}`);
            }
          }}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          disabled={disabled}
          data-testid={testId ? `${testId}-input` : undefined}
        />
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-red-700 dark:text-red-300" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
