'use client';

/**
 * Client spec 21 Dec 2026 §1.3 (G3): the recipients block of every send window.
 * - « À » (1 address: the one who can sign) — contact search + free typing.
 * - « Cc » (unlimited chips) — contact search + free typing / pasting several addresses.
 * - Format checked, duplicates refused (also between À and Cc), suggestions from the document (client, "Facturer à",
 *   tender sender and recipients, project contacts, last send) one click away.
 *
 * Client report 27 Dec 2026 (one click must send): an address typed but not confirmed became a chip 150 ms after the
 * field lost the focus. The first click on « Envoyer » therefore either ran without that address, or was lost because
 * the new chip moved the button under the pointer. Now nothing changes until the pointer is released, and the send
 * button takes the typed text itself with `ref.current.flush()`.
 */
import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { PlusIcon, UserRoundIcon, XIcon } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';
import { isEmailAddress, mergeTypedRecipients, normalizeEmail, splitEmails, type RecipientSuggestion, type SendRecipients } from '@/lib/send/recipients';
import { cn } from '@/lib/utils';

type ContactHit = { email: string; name: string };

/** `flush()`: confirms the typed text now. The recipients to send to, or the message to show when an address is wrong. */
export type RecipientsFieldHandle = { flush: () => { ok: true; value: SendRecipients } | { ok: false; message: string } };

/**
 * Runs `action` once the press that took the focus away is finished (button released and its click handled), so that
 * nothing moves under the pointer. Focus moved with the keyboard: runs at once.
 * Only for a window that calls `flush()`: without it, the click must already find the address in `value`.
 */
let pointerIsDown = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pointerIsDown = true; }, true);
  for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, () => { pointerIsDown = false; }, true);
}
function afterPress(action: () => void) {
  if (!pointerIsDown) {
    window.setTimeout(action, 0);
    return;
  }
  const done = () => {
    window.removeEventListener('pointerup', done, true);
    window.removeEventListener('pointercancel', done, true);
    // The click follows the release: wait for it.
    window.setTimeout(action, 50);
  };
  window.addEventListener('pointerup', done, true);
  window.addEventListener('pointercancel', done, true);
}

function useContactSearch(query: string): ContactHit[] {
  const [hits, setHits] = useState<ContactHit[]>([]);
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/contacts?search=${encodeURIComponent(term)}&limit=8`, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) return;
        const payload = (await response.json()) as { items?: Array<{ name?: string | null; companyName?: string | null; email?: string | null }> };
        setHits(
          (payload.items ?? [])
            .filter((item) => item.email && isEmailAddress(item.email))
            .map((item) => ({ email: normalizeEmail(item.email as string), name: [item.name, item.companyName].filter(Boolean).join(' · ') })),
        );
      } catch {
        // Aborted or offline: no suggestion, typing an address still works.
      }
    }, 200);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);
  return query.trim().length < 2 ? [] : hits;
}

function AddressInput({
  id,
  value,
  onChange,
  onCommit,
  onLeave,
  waitForPress,
  placeholder,
  disabled,
  testId,
  exclude,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onCommit: (emails: string[]) => void;
  /** The field lost the focus: the typed text is confirmed (after the press that took the focus). */
  onLeave: () => void;
  waitForPress: boolean;
  placeholder: string;
  disabled?: boolean;
  testId?: string;
  exclude: string[];
}) {
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const hits = useContactSearch(open ? value : '').filter((hit) => !exclude.includes(hit.email));
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
      if (!value.trim()) {
        if (event.key === 'Enter') event.preventDefault();
        return;
      }
      event.preventDefault();
      onCommit(splitEmails(value));
      setOpen(false);
    }
  }

  return (
    <div className="relative min-w-48 flex-1">
      <Input
        id={id}
        type="text"
        inputMode="email"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className="h-9 border-0 px-1 shadow-none focus-visible:ring-0"
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          const leave = () => {
            setOpen(false);
            onLeave();
          };
          if (waitForPress) afterPress(leave);
          else leave();
        }}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData('text');
          if (/[\s,;]/.test(pasted.trim())) {
            event.preventDefault();
            onCommit(splitEmails(`${value} ${pasted}`));
          }
        }}
        data-testid={testId}
      />
      {open && value.trim().length >= 2 ? (
        <ul role="listbox" className="absolute top-full left-0 z-50 mt-1 max-h-60 w-full min-w-64 overflow-y-auto rounded-lg border bg-popover p-1 shadow-md" data-testid={testId ? `${testId}-results` : undefined}>
          {hits.length === 0 ? (
            <li className="px-2 py-1.5 text-xs text-muted-foreground">{translate(locale, 'sendDialog.noMatch')}</li>
          ) : (
            hits.map((hit) => (
              <li key={hit.email}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onCommit([hit.email]);
                    setOpen(false);
                  }}
                >
                  <UserRoundIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{hit.name || hit.email}</span>
                  <span className="truncate text-xs text-muted-foreground">{hit.email}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

function Chip({ email, onRemove, disabled, testId }: { email: string; onRemove: () => void; disabled?: boolean; testId?: string }) {
  const { locale } = useLocale();
  return (
    <li className="flex max-w-full items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs text-foreground" data-testid={testId}>
      <span className="truncate">{email}</span>
      <button
        type="button"
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-background focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={translate(locale, 'sendDialog.removeChip', { email })}
        onClick={onRemove}
        disabled={disabled}
      >
        <XIcon className="size-3" aria-hidden />
      </button>
    </li>
  );
}

export function RecipientsField({
  value,
  onChange,
  suggestions = [],
  canSign = false,
  disabled,
  testId = 'send-recipients',
  ref,
}: {
  value: SendRecipients;
  onChange: (next: SendRecipients) => void;
  suggestions?: RecipientSuggestion[];
  /** True when the main recipient gets a signing link (quote, tender response, amendment). */
  canSign?: boolean;
  disabled?: boolean;
  testId?: string;
  ref?: Ref<RecipientsFieldHandle>;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `sendDialog.${key}`, vars);
  const baseId = useId();
  const [toText, setToText] = useState('');
  const [ccText, setCcText] = useState('');
  const [error, setError] = useState<{ field: 'to' | 'cc'; message: string } | null>(null);
  const used = useMemo(() => [value.to, ...value.cc].filter(Boolean), [value]);

  // The latest text, for the confirmations that run outside a render (send click, end of a press).
  const typed = useRef({ value, toText, ccText });
  useEffect(() => {
    typed.current = { value, toText, ccText };
  });

  /** `keep`: the text of the other field, left as it is. */
  function confirmTyped(input: { value: SendRecipients; toText: string; ccText: string }, keep: { toText?: string; ccText?: string } = {}) {
    const merged = mergeTypedRecipients(input);
    const result = { ...merged, toText: merged.toText || keep.toText || '', ccText: merged.ccText || keep.ccText || '' };
    typed.current = { value: result.value, toText: result.toText, ccText: result.ccText };
    if (result.value !== input.value) onChange(result.value);
    setToText(result.toText);
    setCcText(result.ccText);
    const message = result.error ? translate(locale, result.error.messageKey, { email: result.error.email }) : null;
    setError(result.error && message ? { field: result.error.field, message } : null);
    return { value: result.value, message };
  }

  function leaveField() {
    const current = typed.current;
    if (current.toText.trim() || current.ccText.trim()) confirmTyped(current);
  }

  const commitTo = (emails: string[]) => confirmTyped({ value, toText: emails.join(' '), ccText: '' }, { ccText });
  const commitCc = (emails: string[]) => confirmTyped({ value, toText: '', ccText: emails.join(' ') }, { toText });

  useImperativeHandle(ref, () => ({
    flush() {
      const current = typed.current;
      if (!current.toText.trim() && !current.ccText.trim()) return { ok: true, value: current.value };
      const { value: next, message } = confirmTyped(current);
      return message ? { ok: false, message } : { ok: true, value: next };
    },
  }));

  const unused = suggestions.filter((entry) => !used.includes(entry.email));
  const fieldClass = cn(
    'flex min-h-11 flex-wrap items-center gap-1.5 rounded-md border bg-background px-2 py-1 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring',
  );

  return (
    <div className="space-y-3" data-testid={testId}>
      <div className="space-y-1.5">
        <Label htmlFor={`${baseId}-to`}>{t('to')}</Label>
        <div className={cn(fieldClass, error?.field === 'to' && 'border-destructive')}>
          {/* The addresses proposed for the document may arrive while someone types: the typed one stays on screen, because
              it is the one that will be used. A window never shows an address and sends to another. */}
          {value.to && !toText.trim() ? (
            <ul className="flex flex-wrap gap-1.5" aria-label={t('to')}>
              <Chip email={value.to} disabled={disabled} onRemove={() => onChange({ ...value, to: '' })} testId={`${testId}-to-chip`} />
            </ul>
          ) : (
            <AddressInput
              id={`${baseId}-to`}
              value={toText}
              onChange={(next) => {
                setToText(next);
                setError(null);
              }}
              onCommit={commitTo}
              onLeave={leaveField}
              waitForPress={ref != null}
              placeholder={t('searchPlaceholder')}
              disabled={disabled}
              exclude={used}
              testId={`${testId}-to-input`}
            />
          )}
        </div>
        <p className="text-xs text-muted-foreground">{canSign ? t('toHintSign') : t('toHint')}</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${baseId}-cc`}>{t('cc')}</Label>
        <div className={cn(fieldClass, error?.field === 'cc' && 'border-destructive')}>
          {value.cc.length ? (
            <ul className="flex max-w-full flex-wrap gap-1.5" aria-label={t('cc')}>
              {value.cc.map((email) => (
                <Chip key={email} email={email} disabled={disabled} onRemove={() => onChange({ ...value, cc: value.cc.filter((entry) => entry !== email) })} testId={`${testId}-cc-chip`} />
              ))}
            </ul>
          ) : null}
          <AddressInput
            id={`${baseId}-cc`}
            value={ccText}
            onChange={(next) => {
              setCcText(next);
              setError(null);
            }}
            onCommit={commitCc}
            onLeave={leaveField}
              waitForPress={ref != null}
            placeholder={t('searchPlaceholder')}
            disabled={disabled}
            exclude={used}
            testId={`${testId}-cc-input`}
          />
        </div>
        <p className="text-xs text-muted-foreground">{canSign ? t('ccHint') : t('ccHintNoSign')}</p>
      </div>

      {error ? (
        <p className="text-sm text-destructive" role="alert" data-testid={`${testId}-error`}>
          {error.message}
        </p>
      ) : null}

      {unused.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">{t('suggestions')}</p>
          <ul className="flex flex-wrap gap-1.5">
            {unused.map((entry) => (
              <li key={entry.email}>
                <button
                  type="button"
                  className="inline-flex min-h-8 items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  disabled={disabled}
                  onClick={() => (value.to ? commitCc([entry.email]) : commitTo([entry.email]))}
                  data-testid={`${testId}-suggestion`}
                >
                  <PlusIcon className="size-3" aria-hidden />
                  <span className="truncate">{entry.name ? `${entry.name} · ${entry.email}` : entry.email}</span>
                  <span className="text-foreground/80">({t(`sources.${entry.source}`)})</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
