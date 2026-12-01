'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { NumberingDocType, ResetPolicy } from '@/lib/numbering/pattern';

export type NumberingDocOverview = {
  pattern: string;
  resetPolicy: ResetPolicy;
  nextNumber: string;
  nextSequence?: number;
  examples: string[];
};

export type NumberingHistoryEntry = {
  docType: NumberingDocType;
  pattern: string;
  resetPolicy: ResetPolicy;
  changedAt: string;
  changedBy: string | null;
  changedByName: string | null;
};

export type NumberingOverviewResponse = {
  success: boolean;
  quote: NumberingDocOverview;
  invoice: NumberingDocOverview;
  history: NumberingHistoryEntry[];
};

export const NUMBERING_SETTINGS_KEY = '/api/settings/numbering';

/** M02/F4: GET /api/settings/numbering (settings:manage). */
export function useNumberingSettings() {
  const { data, error, isLoading, mutate } = useSWR<NumberingOverviewResponse>(NUMBERING_SETTINGS_KEY, fetchJson, { revalidateOnFocus: false });
  return { data, error: error as ApiError | undefined, isLoading, mutate };
}

export type NumberingSaveResult =
  | { ok: true; data: NumberingOverviewResponse }
  | { ok: false; status: number; message: string; fieldErrors: Record<string, string> };

/** PUT /api/settings/numbering with only the changed document types. */
export async function saveNumberingSettings(body: Partial<Record<NumberingDocType, { pattern: string; resetPolicy: ResetPolicy }>>): Promise<NumberingSaveResult> {
  const response = await fetch(NUMBERING_SETTINGS_KEY, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as NumberingOverviewResponse & {
    message?: string;
    errors?: Array<{ field: string; message: string }>;
  };
  if (!response.ok || !payload.success) {
    const fieldErrors: Record<string, string> = {};
    for (const error of payload.errors ?? []) if (!fieldErrors[error.field]) fieldErrors[error.field] = error.message;
    return { ok: false, status: response.status, message: payload.message ?? '', fieldErrors };
  }
  return { ok: true, data: payload };
}
