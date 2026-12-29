'use client';

import { useState, type ReactNode } from 'react';

import { SearchCombobox } from '@/components/materials/SearchCombobox';
import { useLocale } from '@/components/providers/locale-provider';
import { useDebounced } from '@/hooks/useDebounced';
import { useRecord, useRecordOptions, type PickedRecord, type RecordFilter, type RecordSource } from '@/hooks/useRecordOptions';
import { matchesSearch } from '@/lib/contacts/record-options';
import { translate } from '@/lib/i18n/messages';

type FieldProps = {
  id: string;
  /** Shown while nothing is chosen (« Tous les clients », « Aucun »…). */
  noneLabel?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
  ariaLabel?: string;
  testId?: string;
  className?: string;
};

/**
 * Client report 28 Dec 2026 UX-24: the selector of a client, a supplier, a contact or a project, instead of a long
 * dropdown: type a name, the server searches ALL the records (2 000 contacts and more) and the list says how many match.
 * The value stays an id, as with a <select>; a stored value keeps its name even when it is not in the list any more.
 */
export function RecordPicker({
  source,
  value,
  onChange,
  current,
  role,
  statuses,
  footer,
  ...field
}: FieldProps &
  RecordFilter & {
    source: RecordSource;
    value: string;
    /** `record` = what was chosen (null when the field is emptied). */
    onChange: (value: string, record: PickedRecord | null) => void;
    /** The stored record, when the screen already knows its name. */
    current?: { _id: string; name: string } | null;
    footer?: ReactNode;
  }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `recordPicker.${key}`, vars);
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState(false);
  const [picked, setPicked] = useState<PickedRecord | null>(null);
  const search = useDebounced(query);
  const { items, total, loading, failed } = useRecordOptions(source, search, { role, statuses }, opened);
  const known = picked?._id === value ? picked.name : current?._id === value ? current.name : items.find((item) => item._id === value)?.name;
  const stored = useRecord(source, value, !known);

  // Until the answer to what was just typed arrives, only the records that match it are shown: Enter never picks
  // something else.
  const waiting = query.trim() !== search.trim() || loading;
  const options = waiting && query.trim() ? items.filter((item) => matchesSearch(query, item.name, item.hint)) : items;
  const more = !waiting && total > items.length ? t('more', { shown: items.length, total }) : null;

  return (
    <SearchCombobox
      inputId={field.id}
      query={query}
      onQueryChange={setQuery}
      options={options.map((item) => ({ id: item._id, label: item.name, hint: item.hint ?? undefined }))}
      loading={waiting}
      selected={value ? { id: value, label: known ?? stored?.name ?? t('unknown') } : null}
      onSelect={(option) => {
        const record = option ? (items.find((item) => item._id === option.id) ?? null) : null;
        setPicked(record);
        onChange(record?._id ?? '', record);
      }}
      placeholder={field.noneLabel ?? t('search')}
      emptyText={failed ? t('failed') : waiting ? t('searching') : t('none')}
      clearLabel={t('change')}
      onOpen={() => setOpened(true)}
      selectionOnly
      footer={
        more || footer ? (
          <>
            {more ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground" role="status">
                {more}
              </p>
            ) : null}
            {footer}
          </>
        ) : null
      }
      disabled={field.disabled}
      required={field.required}
      invalid={field.invalid}
      describedBy={field.describedBy}
      ariaLabel={field.ariaLabel}
      testId={field.testId}
      className={field.className}
    />
  );
}

/** The same selector over a list the screen already holds in full. */
export function OptionPicker({
  options,
  value,
  onChange,
  loading = false,
  ...field
}: FieldProps & { options: readonly PickedRecord[]; value: string; onChange: (value: string) => void; loading?: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `recordPicker.${key}`, vars);
  const [query, setQuery] = useState('');
  const matches = query.trim() ? options.filter((item) => matchesSearch(query, item.name, item.hint)) : options;
  const shown = matches.slice(0, 100);
  return (
    <SearchCombobox
      inputId={field.id}
      query={query}
      onQueryChange={setQuery}
      options={shown.map((item) => ({ id: item._id, label: item.name, hint: item.hint ?? undefined }))}
      loading={loading}
      selected={value ? { id: value, label: options.find((item) => item._id === value)?.name ?? t('unknown') } : null}
      onSelect={(option) => onChange(option?.id ?? '')}
      placeholder={field.noneLabel ?? t('search')}
      emptyText={loading ? t('searching') : t('none')}
      clearLabel={t('change')}
      selectionOnly
      footer={matches.length > shown.length ? <p className="px-2 py-1.5 text-xs text-muted-foreground">{t('more', { shown: shown.length, total: matches.length })}</p> : null}
      disabled={field.disabled}
      required={field.required}
      invalid={field.invalid}
      describedBy={field.describedBy}
      ariaLabel={field.ariaLabel}
      testId={field.testId}
      className={field.className}
    />
  );
}
