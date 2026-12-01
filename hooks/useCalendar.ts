'use client';

import useSWR, { preload } from 'swr';

import { buildKey } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';

export type CalendarFeedItem = {
  id: string;
  source: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  link: string;
  color: string;
  readOnly: boolean;
  recordId: string;
  event?: Record<string, unknown>;
};

type FeedResponse = { success: boolean; items: CalendarFeedItem[]; sources: string[]; range: { from: string; to: string } };

export function calendarKey(params: { from: string; to: string; sources?: string[]; userId?: string | null }) {
  return buildKey('/api/calendar', { from: params.from, to: params.to, sources: params.sources, userId: params.userId ?? undefined });
}

/** M03/F1: GET /api/calendar for the visible range (≤ 92 days); `prefetch` warms the next range. */
export function useCalendar(params: { from: string; to: string; sources?: string[]; userId?: string | null } | null) {
  const key = params ? calendarKey(params) : null;
  const { data, error, isLoading, mutate } = useSWR<FeedResponse>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { items: data?.items ?? [], sources: data?.sources ?? [], isLoading, error: error as ApiError | undefined, mutate };
}

export function prefetchCalendar(params: { from: string; to: string; sources?: string[]; userId?: string | null }) {
  void preload(calendarKey(params), fetchJson);
}
