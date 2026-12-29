'use client';

import useSWR from 'swr';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fetchJson } from '@/hooks/useCustomFields';

type T = (key: string, vars?: Record<string, string | number>) => string;
type Signatory = { _id: string; name: string; jobTitle: string | null };

/**
 * Client report 28 Dec 2026: who signs the offer letter, with full name and position. The list is the team of the
 * company; both fields stay editable (a position missing in the profile, someone who has no account).
 */
export function SignatoryFields({ name, title, disabled, onChange, t }: { name: string; title: string; disabled: boolean; onChange: (next: { name: string; title: string }) => void; t: T }) {
  const { data } = useSWR<{ items: Signatory[] }>('/api/tenders/signatories', fetchJson, { revalidateOnFocus: false, shouldRetryOnError: false });
  const people = data?.items ?? [];
  const chosen = people.find((person) => person.name === name)?._id ?? '';
  return (
    <div className="space-y-1.5" data-testid="respond-signatory">
      <Label htmlFor="respond-signatory-select">
        {t('signatory')}
      </Label>
      {people.length ? (
        <select
          id="respond-signatory-select"
          className="h-9 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-60"
          value={chosen}
          disabled={disabled}
          onChange={(event) => {
            const person = people.find((entry) => entry._id === event.target.value);
            onChange(person ? { name: person.name, title: person.jobTitle ?? '' } : { name: '', title: '' });
          }}
          data-testid="respond-signatory-select"
        >
          <option value="">{t('signatoryChoose')}</option>
          {people.map((person) => (
            <option key={person._id} value={person._id}>
              {[person.name, person.jobTitle].filter(Boolean).join(' – ')}
            </option>
          ))}
        </select>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <Input
          id={people.length ? undefined : 'respond-signatory-select'}
          className="h-9"
          maxLength={120}
          aria-label={t('signatoryName')}
          placeholder={t('signatoryName')}
          disabled={disabled}
          value={name}
          onChange={(event) => onChange({ name: event.target.value, title })}
          data-testid="respond-signatory-name"
        />
        <Input
          className="h-9"
          maxLength={120}
          aria-label={t('signatoryTitle')}
          placeholder={t('signatoryTitlePlaceholder')}
          disabled={disabled}
          value={title}
          onChange={(event) => onChange({ name, title: event.target.value })}
          data-testid="respond-signatory-title"
        />
      </div>
      <p className="text-xs text-muted-foreground">{t('signatoryHint')}</p>
    </div>
  );
}
