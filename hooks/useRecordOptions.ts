'use client';

import useSWR from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import { projectsKey } from '@/hooks/useProjects';
import type { ClientRole } from '@/lib/clients/roles';
import { RECORD_OPTIONS_LIMIT, type RecordOption } from '@/lib/contacts/record-options';

/**
 * Client report 28 Dec 2026 UX-24: where a searchable selector finds its records. `expense…`: the suppliers and clients
 * an expense can name (expenses right, not the contacts right).
 */
export type RecordSource = 'client' | 'supplier' | 'project' | 'expenseClient' | 'expenseSupplier';
export type PickedRecord = RecordOption & { clientId?: string | null; status?: string | null };
export type RecordFilter = { role?: ClientRole | null; statuses?: readonly string[] };

type OptionsPayload = { items: RecordOption[]; total: number };
type ProjectRow = { _id: string; number: string; name: string; status?: string | null; clientId?: string | null; client?: { name: string } | null };
type ProjectsPayload = { items: ProjectRow[]; pagination: { total: number } };

const PATHS = { client: '/api/clients/options', supplier: '/api/suppliers/options', expenseClient: '/api/expenses/lookups/options', expenseSupplier: '/api/expenses/lookups/options' } as const;
const KINDS = { client: undefined, supplier: undefined, expenseClient: 'client', expenseSupplier: 'supplier' } as const;
const RECORD_ID = /^[a-f0-9]{24}$/i;

export function projectRecord(row: ProjectRow): PickedRecord {
  return { _id: row._id, name: `${row.number} · ${row.name}`, hint: row.client?.name ?? null, clientId: row.clientId ?? null, status: row.status ?? null };
}

/** The request of one page of matches (exported for its test). */
export function recordOptionsKey(source: RecordSource, search: string, filter: RecordFilter = {}): string {
  const text = search.trim().slice(0, 100);
  if (source === 'project') return projectsKey({ search: text, status: filter.statuses ? [...filter.statuses] : undefined, limit: RECORD_OPTIONS_LIMIT, sortBy: 'number', sortOrder: 'desc' });
  return buildKey(PATHS[source], { kind: KINDS[source], search: text, role: source === 'client' ? filter.role : undefined, limit: RECORD_OPTIONS_LIMIT });
}

/** The matches of a search among all the records (the first ones, with how many there are). */
export function useRecordOptions(source: RecordSource, search: string, filter: RecordFilter, enabled: boolean) {
  const { data, error, isLoading } = useSWR<OptionsPayload | ProjectsPayload>(enabled ? recordOptionsKey(source, search, filter) : null, fetchJson, {
    revalidateOnFocus: false,
    keepPreviousData: true,
    dedupingInterval: 5000,
  });
  // A search that failed does not show the previous one's matches as its own.
  const items: PickedRecord[] = !data || error ? [] : 'pagination' in data ? data.items.map(projectRecord) : data.items;
  const total = !data || error ? 0 : 'pagination' in data ? data.pagination.total : data.total;
  return { items, total, loading: isLoading, failed: Boolean(error) };
}

/** One record by its id: the name of a value already stored. Null while it loads, or when it cannot be read. */
export function useRecord(source: RecordSource, id: string | null | undefined, enabled = true): PickedRecord | null {
  const known = enabled && id && RECORD_ID.test(id) ? id : null;
  const key = !known ? null : source === 'project' ? `/api/projects/${known}` : buildKey(PATHS[source], { kind: KINDS[source], id: known });
  const { data } = useSWR<OptionsPayload | { item: ProjectRow }>(key, fetchJson, { revalidateOnFocus: false, shouldRetryOnError: false });
  if (!data) return null;
  if ('item' in data) return data.item ? projectRecord(data.item) : null;
  return data.items[0] ?? null;
}
