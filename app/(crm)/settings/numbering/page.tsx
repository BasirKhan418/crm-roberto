'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { AlertTriangleIcon, LockIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { saveNumberingSettings, useNumberingSettings, type NumberingDocOverview, type NumberingOverviewResponse } from '@/hooks/useNumberingSettings';
import { resolveTranslatedText, translate } from '@/lib/i18n/messages';
import { PATTERN_TOKENS, previewExamples, validatePattern, type NumberingDocType, type ResetPolicy } from '@/lib/numbering/pattern';

type Draft = { pattern: string; resetPolicy: ResetPolicy };
type Locale = 'en' | 'fr';
const DOC_TYPES: NumberingDocType[] = ['quote', 'invoice'];

function DocCard({
  docType,
  saved,
  draft,
  onChange,
  serverError,
  locked,
  disabled,
  locale,
}: {
  docType: NumberingDocType;
  saved: NumberingDocOverview;
  draft: Draft;
  onChange: (next: Draft) => void;
  serverError: string | null;
  locked: boolean;
  disabled: boolean;
  locale: Locale;
}) {
  const t = (key: string, values?: Record<string, string>) => translate(locale, `numbering.ui.${key}`, values);
  const inputRef = useRef<HTMLInputElement>(null);
  const validation = validatePattern(draft.pattern, draft.resetPolicy);
  const clientError = validation.ok ? null : translate(locale, `numbering.${validation.code}`);
  const fromSeq = draft.resetPolicy === saved.resetPolicy ? saved.nextSequence ?? 1 : 1;
  const examples = validation.ok ? previewExamples(draft.pattern, draft.resetPolicy, { fromSeq }) : [];
  const error = clientError ?? (serverError ? resolveTranslatedText(locale, serverError) : null);
  const id = `numbering-${docType}`;

  // Caret to restore after a token insert. Applied in a layout effect right after React commits the new value
  // (never later): a deferred requestAnimationFrame could fire after the user started typing again and collapse
  // their selection, so the next input was appended (root cause of the numbering E2E flake under load).
  const pendingCaret = useRef<{ value: string; position: number } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingCaret.current;
    const input = inputRef.current;
    if (!pending || !input) return;
    pendingCaret.current = null;
    if (input.value !== pending.value) return;
    input.focus();
    input.setSelectionRange(pending.position, pending.position);
  }, [draft.pattern]);

  function insertToken(token: string) {
    const input = inputRef.current;
    const start = input?.selectionStart ?? draft.pattern.length;
    const end = input?.selectionEnd ?? draft.pattern.length;
    const next = `${draft.pattern.slice(0, start)}${token}${draft.pattern.slice(end)}`;
    pendingCaret.current = { value: next, position: start + token.length };
    onChange({ ...draft, pattern: next });
  }

  return (
    <Card data-testid={`numbering-card-${docType}`}>
      <CardHeader>
        <CardTitle className="text-base">{t(docType === 'quote' ? 'quoteTitle' : 'invoiceTitle')}</CardTitle>
        <CardDescription>{t('current', { number: saved.nextNumber })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {docType === 'invoice' ? (
          <div role="note" className="flex gap-2 rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200" data-testid="numbering-invoice-warning">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div>
              <p className="font-medium">{t('invoiceWarningTitle')}</p>
              <p>{t('invoiceWarning')}</p>
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-pattern`}>{t('pattern')}</Label>
          <Input
            id={`${id}-pattern`}
            ref={inputRef}
            value={draft.pattern}
            maxLength={60}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-help${error ? ` ${id}-error` : ''}`}
            data-testid={`numbering-${docType}-pattern`}
            onChange={(event) => onChange({ ...draft, pattern: event.target.value })}
          />
          <div className="flex flex-wrap gap-1.5">
            {PATTERN_TOKENS.map((token) => (
              <Button
                key={token}
                type="button"
                variant="outline"
                size="sm"
                className="h-8 font-mono text-xs"
                disabled={disabled}
                aria-label={t('insertToken', { token })}
                onClick={() => insertToken(token)}
              >
                {token}
              </Button>
            ))}
          </div>
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {t('patternHelp')}
          </p>
          {error ? (
            <p id={`${id}-error`} role="alert" className="text-xs text-destructive" data-testid={`numbering-${docType}-error`}>
              {error}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label id={`${id}-reset-label`}>{t('resetPolicy')}</Label>
          <RadioGroup
            aria-labelledby={`${id}-reset-label`}
            value={draft.resetPolicy}
            onValueChange={(value) => onChange({ ...draft, resetPolicy: value as ResetPolicy })}
            className="flex flex-wrap gap-4"
            disabled={disabled}
          >
            {(['yearly', 'never'] as const).map((policy) => (
              <div key={policy} className="flex items-center gap-2">
                <RadioGroupItem id={`${id}-reset-${policy}`} value={policy} data-testid={`numbering-${docType}-reset-${policy}`} />
                <Label htmlFor={`${id}-reset-${policy}`} className="font-normal">
                  {t(policy === 'yearly' ? 'resetYearly' : 'resetNever')}
                </Label>
              </div>
            ))}
          </RadioGroup>
          {locked ? (
            <div role="alert" className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm" data-testid={`numbering-${docType}-locked`}>
              <LockIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <div>
                <p className="font-medium">{t('lockedTitle')}</p>
                <p className="text-muted-foreground">{t('lockedHelp')}</p>
              </div>
            </div>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-medium">{t('preview')}</p>
          {examples.length > 0 ? (
            <ul className="flex flex-wrap gap-2" data-testid={`numbering-preview-${docType}`} aria-live="polite">
              {examples.map((example) => (
                <li key={example} className="rounded-md bg-muted px-2 py-1 font-mono text-sm">
                  {example}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground" data-testid={`numbering-preview-${docType}`}>
              {t('previewInvalid')}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function draftsFrom(data: NumberingOverviewResponse): Record<NumberingDocType, Draft> {
  return {
    quote: { pattern: data.quote.pattern, resetPolicy: data.quote.resetPolicy },
    invoice: { pattern: data.invoice.pattern, resetPolicy: data.invoice.resetPolicy },
  };
}

export default function NumberingSettingsPage() {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `numbering.ui.${key}`);
  const { data, error, isLoading, mutate } = useNumberingSettings();
  const [drafts, setDrafts] = useState<Record<NumberingDocType, Draft> | null>(null);
  const [loadedFrom, setLoadedFrom] = useState<NumberingOverviewResponse | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [locked, setLocked] = useState<Partial<Record<NumberingDocType, boolean>>>({});
  const [saving, setSaving] = useState(false);

  // Re-initialise the drafts whenever fresh server data arrives (first load and after save).
  if (data && data !== loadedFrom) {
    setLoadedFrom(data);
    setDrafts(draftsFrom(data));
  }

  const changed = useMemo(() => {
    if (!data || !drafts) return [] as NumberingDocType[];
    return DOC_TYPES.filter((doc) => drafts[doc].pattern !== data[doc].pattern || drafts[doc].resetPolicy !== data[doc].resetPolicy);
  }, [data, drafts]);
  const hasClientErrors = drafts ? changed.some((doc) => !validatePattern(drafts[doc].pattern, drafts[doc].resetPolicy).ok) : false;

  // Client spec 21 Dec 2026 §1.1 (G1): leaving with unsaved changes asks first.
  useUnsavedChangesGuard({ isDirty: changed.length > 0, onSave: () => save() });

  async function save(): Promise<boolean> {
    if (!drafts || changed.length === 0) {
      toast.info(t('noChanges'));
      return false;
    }
    setSaving(true);
    setServerErrors({});
    try {
      const body = Object.fromEntries(changed.map((doc) => [doc, drafts[doc]]));
      const result = await saveNumberingSettings(body);
      if (!result.ok) {
        if (result.status === 409 && result.message.includes('numbering.resetPolicyLocked')) {
          const lockedDocs = Object.keys(result.fieldErrors)
            .map((field) => field.split('.')[0])
            .filter((doc): doc is NumberingDocType => doc === 'quote' || doc === 'invoice');
          const targets = lockedDocs.length > 0 ? lockedDocs : changed.filter((doc) => drafts[doc].resetPolicy !== data?.[doc].resetPolicy);
          setLocked(Object.fromEntries(targets.map((doc) => [doc, true])));
        }
        setServerErrors(
          Object.fromEntries(
            Object.entries(result.fieldErrors)
              .filter(([field]) => field.endsWith('.pattern'))
              .map(([field, message]) => [field.split('.')[0], message])
          )
        );
        toast.error(resolveTranslatedText(locale, result.message, t('saveFailed')));
        return false;
      }
      setLocked({});
      await mutate(result.data, { revalidate: false });
      toast.success(t('saved'));
      return true;
    } catch {
      toast.error(t('saveFailed'));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const dateFormatter = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('pageTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('pageDescription')}</p>
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading || !data || !drafts ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-80 w-full rounded-xl" />
          <Skeleton className="h-80 w-full rounded-xl" />
        </div>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            {DOC_TYPES.map((doc) => (
              <DocCard
                key={doc}
                docType={doc}
                saved={data[doc]}
                draft={drafts[doc]}
                locale={locale}
                disabled={saving}
                locked={Boolean(locked[doc])}
                serverError={serverErrors[doc] ?? null}
                onChange={(next) => {
                  setDrafts((prev) => (prev ? { ...prev, [doc]: next } : prev));
                  setServerErrors((prev) => ({ ...prev, [doc]: '' }));
                  if (next.resetPolicy === data[doc].resetPolicy) setLocked((prev) => ({ ...prev, [doc]: false }));
                }}
              />
            ))}
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" disabled={saving || changed.length === 0} onClick={() => setDrafts(draftsFrom(data))}>
              {t('reset')}
            </Button>
            <Button type="button" onClick={() => void save()} disabled={saving || changed.length === 0 || hasClientErrors} data-testid="numbering-save">
              {saving ? t('saving') : t('save')}
            </Button>
          </div>

          <section className="space-y-2" data-testid="numbering-history">
            <h3 className="text-base font-semibold">{t('history')}</h3>
            {data.history.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('historyEmpty')}</p>
            ) : (
              <>
                <ul className="space-y-2 md:hidden">
                  {data.history.map((entry, index) => (
                    <li key={`${entry.changedAt}-${index}`} className="rounded-lg border p-3 text-sm">
                      <p className="font-medium">
                        {t(entry.docType === 'quote' ? 'quoteTitle' : 'invoiceTitle')} · <span className="font-mono">{entry.pattern}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t(entry.resetPolicy === 'yearly' ? 'resetYearly' : 'resetNever')} · {dateFormatter.format(new Date(entry.changedAt))}
                        {entry.changedByName ? ` · ${entry.changedByName}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
                <div className="hidden rounded-xl border md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('historyDocType')}</TableHead>
                        <TableHead>{t('historyPattern')}</TableHead>
                        <TableHead>{t('historyPolicy')}</TableHead>
                        <TableHead>{t('historyChangedAt')}</TableHead>
                        <TableHead>{t('historyBy')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.history.map((entry, index) => (
                        <TableRow key={`${entry.changedAt}-${index}`}>
                          <TableCell>{t(entry.docType === 'quote' ? 'quoteTitle' : 'invoiceTitle')}</TableCell>
                          <TableCell className="font-mono">{entry.pattern}</TableCell>
                          <TableCell>{t(entry.resetPolicy === 'yearly' ? 'resetYearly' : 'resetNever')}</TableCell>
                          <TableCell>{dateFormatter.format(new Date(entry.changedAt))}</TableCell>
                          <TableCell>{entry.changedByName ?? '—'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
