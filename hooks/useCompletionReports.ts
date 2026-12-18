'use client';

import useSWR from 'swr';

import { buildKey, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { CompletionStatus } from '@/lib/construction/constants';
import type { ProjectMediaPhase } from '@/lib/media/constants';
import type { MediaItem } from '@/lib/media/ui-gallery';
import type { SendRemoteInput, SignOnsiteInput, UpdateCompletionReportInput } from '@/validators/completion-report.schema';

/**
 * M07/F4: completion reports (procès-verbal de réception) of a project, and the public acceptance page.
 * Client shapes mirror db/repository/completion-report.ts serializeCompletionReport / publicCompletionView (money
 * fields are ABSENT without projectFinancials:view, or on the public page when the company hides amounts).
 */

export type CompletionWorkLine = {
  workItemId?: string;
  number: string | null;
  description: string;
  unit: string | null;
  contractQuantity: number;
  completedQuantity: number;
  completedPercent: number;
  contractAmountExclTax?: number | null;
};

export type CompletionAmendmentLine = { amendmentId?: string; number: string | null; title: string; netExclTax?: number };

export type CompletionReservation = {
  _id: string;
  description: string;
  mediaIds: string[];
  dueDate: string | null;
  addedBy: 'company' | 'customer';
  resolvedAt: string | null;
  resolvedBy: string | null;
};

export type CompletionReport = {
  _id: string;
  projectId: string;
  clientId: string;
  version: number;
  supersedesId: string | null;
  status: CompletionStatus;
  completionDate: string | null;
  summary: string | null;
  workSnapshot: CompletionWorkLine[];
  amendmentSnapshot: CompletionAmendmentLine[];
  mediaIds: string[];
  reservations: CompletionReservation[];
  customerComments: string | null;
  /** Garage sector (§14): restitution data. */
  garage?: { finalMileageKm: number | null; testDrive: boolean | null; testDriveNotes: string | null; keysHandedOver?: boolean | null; recommendations: string | null } | null;
  signature: {
    method: 'onsite' | 'remote' | null;
    signerName: string | null;
    signerEmail: string | null;
    signedAt: string | null;
    ip: string | null;
    userAgent: string | null;
    geo: { lat: number; lng: number } | null;
    tokenExpiresAt: string | null;
    refusalReason: string | null;
  };
  sentAt: string | null;
  sentTo: string[];
  pdfSha256: string | null;
  pdfUrl: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

/** Client report 17 Dec 2026 (R22): `clientEmail` = the project client's e-mail (on-site signer default). */
type ListResponse = { success: boolean; items: CompletionReport[]; clientEmail?: string | null };
type ItemResponse = { success: boolean; item: CompletionReport };

export function completionReportsKey(projectId: string): string {
  return `/api/projects/${projectId}/completion-reports`;
}

/** Every version of the project's report, newest first (GET /api/projects/[id]/completion-reports). */
export function useCompletionReports(projectId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(projectId ? completionReportsKey(projectId) : null, fetchJson, { revalidateOnFocus: false });
  return { reports: data?.items ?? null, clientEmail: data?.clientEmail ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

type PhotoPage = { success: boolean; items: MediaItem[]; pagination: { total: number } };

/** Project photos of one phase for the photo picker (newest first, up to 100 = the media API's page maximum). */
export function useCompletionPhotos(projectId: string | null, phase: ProjectMediaPhase) {
  const { data, error, isLoading, mutate } = useSWR<PhotoPage>(projectId ? buildKey(`/api/projects/${projectId}/media`, { kind: 'photo', phase, limit: 100, page: 1 }) : null, fetchJson, {
    revalidateOnFocus: false,
  });
  return { photos: data?.items ?? null, total: data?.pagination.total ?? 0, isLoading, error: error as ApiError | undefined, mutate };
}

/** The three phases at once (Before / During / After), for the picker and the read-only photo strip. */
export function useCompletionPhotoGroups(projectId: string | null) {
  const before = useCompletionPhotos(projectId, 'before');
  const during = useCompletionPhotos(projectId, 'during');
  const after = useCompletionPhotos(projectId, 'after');
  const groups = [
    { phase: 'before' as const, ...before },
    { phase: 'during' as const, ...during },
    { phase: 'after' as const, ...after },
  ];
  return {
    groups,
    isLoading: groups.some((group) => group.isLoading && !group.photos),
    error: groups.find((group) => group.error)?.error,
    retry: () => groups.forEach((group) => void group.mutate()),
  };
}

// ── mutations (the caller mutate()s the list afterwards) ─────────────────────────────────────────────────────────

const reportUrl = (projectId: string, reportId: string, rest = '') => `${completionReportsKey(projectId)}/${reportId}${rest}`;

export const completionApi = {
  create: (projectId: string) => sendBusinessRequest<ItemResponse>(completionReportsKey(projectId), 'POST', {}),
  update: (projectId: string, reportId: string, body: UpdateCompletionReportInput) => sendBusinessRequest<ItemResponse>(reportUrl(projectId, reportId), 'PATCH', body),
  signOnsite: (projectId: string, reportId: string, body: SignOnsiteInput) => sendBusinessRequest<ItemResponse>(reportUrl(projectId, reportId, '/sign-onsite'), 'POST', body),
  sendRemote: (projectId: string, reportId: string, body: SendRemoteInput) =>
    sendBusinessRequest<{ success: boolean; item: CompletionReport; link: string; emailSent: boolean }>(reportUrl(projectId, reportId, '/send-remote'), 'POST', body),
  newVersion: (projectId: string, reportId: string) => sendBusinessRequest<ItemResponse>(reportUrl(projectId, reportId, '/new-version'), 'POST'),
  resolveReservation: (projectId: string, reportId: string, reservationId: string) =>
    sendBusinessRequest<ItemResponse>(reportUrl(projectId, reportId, `/reservations/${reservationId}/resolve`), 'PATCH'),
  /** Client report 16 Dec 2026: « Annuler la levée » (DELETE on the same resource). */
  reopenReservation: (projectId: string, reportId: string, reservationId: string) =>
    sendBusinessRequest<ItemResponse>(reportUrl(projectId, reportId, `/reservations/${reservationId}/resolve`), 'DELETE'),
};

// ── public page (/completion/[token]) ───────────────────────────────────────────────────────────────────────────

export type PublicCompletion = {
  company: { name: string };
  garage?: boolean;
  restitution?: { finalMileageKm: number | null; testDrive: boolean | null; testDriveNotes: string | null; keysHandedOver?: boolean | null; recommendations: string | null } | null;
  project: { number: string | null; name: string | null; city: string | null };
  client: { name: string };
  version: number;
  status: 'sent';
  completionDate: string;
  summary: string | null;
  showAmounts: boolean;
  workSnapshot: CompletionWorkLine[];
  amendments: CompletionAmendmentLine[];
  photoCount: number;
  reservations: Array<{ description: string; dueDate: string | null; addedBy: 'company' | 'customer' }>;
  customerComments: string | null;
  expiresAt: string;
  previewPdfUrl: string;
};

/**
 * What the public link resolves to. Codes mirror app/api/sign/[token]: 404 unknown, 410 expired or replaced
 * (`closed`: a newer version / the report was withdrawn), 409 already signed / refused, 429 rate limited.
 */
export type PublicCompletionState =
  | { kind: 'ready'; item: PublicCompletion }
  | { kind: 'notFound' }
  | { kind: 'expired' }
  | { kind: 'closed' }
  | { kind: 'decided'; state: 'signed' | 'refused' }
  | { kind: 'rateLimited' }
  | { kind: 'error' };

export function publicCompletionUrl(token: string, rest = ''): string {
  return `/api/public/completion/${encodeURIComponent(token)}${rest}`;
}

export function publicStateOf(status: number, payload: { item?: PublicCompletion; state?: string } | null): PublicCompletionState {
  if (status === 200 && payload?.item) return { kind: 'ready', item: payload.item };
  if (status === 404) return { kind: 'notFound' };
  if (status === 410) return payload?.state === 'closed' ? { kind: 'closed' } : { kind: 'expired' };
  if (status === 409) return { kind: 'decided', state: payload?.state === 'refused' ? 'refused' : 'signed' };
  if (status === 429) return { kind: 'rateLimited' };
  return { kind: 'error' };
}

async function fetchPublicCompletion(url: string): Promise<PublicCompletionState> {
  const response = await fetch(url, { cache: 'no-store' });
  const payload = (await response.json().catch(() => null)) as { item?: PublicCompletion; state?: string } | null;
  return publicStateOf(response.status, payload);
}

/** GET /api/public/completion/[token] (no session). Never retried automatically: the route is rate limited. */
export function usePublicCompletion(token: string | null) {
  const { data, error, isLoading, mutate } = useSWR<PublicCompletionState>(token ? publicCompletionUrl(token) : null, fetchPublicCompletion, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  });
  return { state: data ?? (error ? ({ kind: 'error' } as const) : null), isLoading, mutate };
}
