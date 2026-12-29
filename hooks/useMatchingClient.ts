'use client';

import useSWR, { useSWRConfig } from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import { useRecord } from '@/hooks/useRecordOptions';
import { matchingClient, type RecordOption, type WantedClient } from '@/lib/contacts/record-options';
import { clientSearchWord } from '@/lib/tenders/document-info';

const PATH = '/api/clients/options';
const OPTIONS = { revalidateOnFocus: false, shouldRetryOnError: false } as const;

/**
 * Client report 28 Dec 2026 UX-24: the contact that a document names (its client, its syndic, the one who sent it), looked
 * up among ALL the contacts. Read from the first 100 of the list, an existing client was proposed for creation again.
 */
export function useMatchingClient({ id, email, name }: WantedClient): RecordOption | null {
  const known = useRecord('client', id);
  const mail = email?.trim() ?? '';
  const word = clientSearchWord(name ?? '');
  const byMail = useSWR<{ items: RecordOption[] }>(!known && mail ? buildKey(PATH, { search: mail, limit: 20 }) : null, fetchJson, OPTIONS);
  const byName = useSWR<{ items: RecordOption[] }>(!known && word ? buildKey(PATH, { search: word, limit: 100 }) : null, fetchJson, OPTIONS);
  return known ?? matchingClient([...(byMail.data?.items ?? []), ...(byName.data?.items ?? [])], { email, name });
}

/** Reads the contacts again (one was just created). */
export function useRefreshClientOptions() {
  const { mutate } = useSWRConfig();
  return () => mutate((key) => typeof key === 'string' && key.startsWith(PATH));
}
