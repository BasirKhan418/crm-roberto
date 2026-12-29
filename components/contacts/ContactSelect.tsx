'use client';

import { RecordPicker } from '@/components/contacts/RecordPicker';
import { useLocale } from '@/components/providers/locale-provider';
import type { ClientRole } from '@/lib/clients/roles';
import { translate } from '@/lib/i18n/messages';

export const nativeSelectClass = 'h-10 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-60';

/**
 * A contact of one role (insurer, leasing company, expert…), or any contact when `role` is null: a searchable selector
 * over all the contacts (client report 28 Dec 2026 UX-24). The stored contact stays selected even when it no longer
 * holds the role.
 */
export function ContactSelect({
  id,
  role,
  value,
  onChange,
  current,
  noneLabel,
}: {
  id: string;
  role: ClientRole | null;
  value: string;
  onChange: (value: string) => void;
  current: { _id: string; name: string } | null;
  noneLabel?: string;
}) {
  const { locale } = useLocale();
  return <RecordPicker source="client" role={role} id={id} testId={id} value={value} onChange={(next) => onChange(next)} current={current} noneLabel={noneLabel ?? translate(locale, 'vehicles.fields.none')} />;
}
