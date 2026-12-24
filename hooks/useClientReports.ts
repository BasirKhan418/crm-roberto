'use client';

import useSWR from 'swr';

import type { ClientReportFrequency, ClientReportStatus } from '@/lib/client-reports/constants';

/** Client spec 21 Dec 2026 §3.3: the client progress reports of a project (GET /api/projects/[id]/client-reports). */
export type ClientReportSend = {
  _id: string;
  sentAt: string;
  status: 'pending' | 'sent' | 'failed';
  recipients: Array<{ email: string; role: 'to' | 'cc'; openedAt: string | null; openCount: number }>;
};

export type ClientReportItem = {
  _id: string;
  projectId: string;
  number: number;
  status: ClientReportStatus;
  periodFrom: string | null;
  periodTo: string;
  globalPercent: number;
  sections: Array<{ workItemId: string | null; label: string; percent: number }>;
  photoIds: string[];
  candidatePhotoIds?: string[];
  candidateExtraWorks?: Array<{ amendmentId: string | null; title: string; status: string }>;
  extraWorks: Array<{ amendmentId: string | null; title: string; status: string }>;
  weatherStopDays: number;
  reservations: string | null;
  forecast: { plannedEnd: string | null; lateDays: number };
  message: string | null;
  sentAt: string | null;
  hasPdf: boolean;
  send: ClientReportSend | null;
};

export type ClientReportSettings = { frequency: ClientReportFrequency; everyDays: number | null; nextDue: string | null };

async function getJson<R>(url: string): Promise<R> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as R;
}

export function useClientReports(projectId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ items: ClientReportItem[]; settings: ClientReportSettings }>(projectId ? `/api/projects/${projectId}/client-reports` : null, getJson, { revalidateOnFocus: false });
  return { items: data?.items ?? null, settings: data?.settings ?? null, error, isLoading, mutate };
}
