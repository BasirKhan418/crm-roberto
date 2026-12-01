'use client';

import useSWR from 'swr';

import type { CustomFieldDefinitionLike, CustomFieldEntity } from '@/lib/custom-fields/constants';

/** A definition as returned by GET /api/custom-fields. */
export type CustomFieldDefinitionItem = CustomFieldDefinitionLike & { _id: string };

type ListResponse = { success: boolean; items?: CustomFieldDefinitionItem[]; message?: string };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' });
  const payload = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new ApiError(payload.message || `HTTP ${response.status}`, response.status);
  return payload;
}

export function customFieldsKey(entity: CustomFieldEntity | null, includeArchived = false): string | null {
  return entity ? `/api/custom-fields?entity=${entity}&includeArchived=${includeArchived}` : null;
}

/** M02: definitions of one entity (SWR key /api/custom-fields?entity=<e>&includeArchived=<b>). */
export function useCustomFields(entity: CustomFieldEntity | null, options: { includeArchived?: boolean } = {}) {
  const key = customFieldsKey(entity, Boolean(options.includeArchived));
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(key, fetchJson, { revalidateOnFocus: false });
  return {
    definitions: data?.items ?? [],
    isLoading,
    error: error as ApiError | undefined,
    mutate,
  };
}
