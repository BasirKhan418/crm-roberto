'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { useContactsByRole } from '@/hooks/useContactsByRole';
import type { ClientRole } from '@/lib/clients/roles';
import { translate } from '@/lib/i18n/messages';

export const nativeSelectClass = 'h-10 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-60';

/**
 * A contact of one role (insurer, leasing company, expert…), or any contact when `role` is null. The stored contact
 * stays selectable even when it no longer holds the role.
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
  const { contacts, isLoading } = useContactsByRole(role);
  const options = current && !contacts.some((contact) => contact._id === current._id) ? [current, ...contacts] : contacts;
  return (
    <select id={id} className={nativeSelectClass} value={value} onChange={(event) => onChange(event.target.value)} disabled={isLoading} data-testid={id}>
      <option value="">{noneLabel ?? translate(locale, 'vehicles.fields.none')}</option>
      {options.map((contact) => (
        <option key={contact._id} value={contact._id}>
          {contact.name}
        </option>
      ))}
    </select>
  );
}
