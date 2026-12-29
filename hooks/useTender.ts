'use client';

import { useState } from 'react';
import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import { isTenderPolling, TENDER_POLL_MS } from '@/hooks/useTenders';
import type { TenderIssueCode, TenderRowKind, TenderSourceType, TenderStatus } from '@/lib/tenders/constants';
import type { TenderDocumentInfo } from '@/lib/tenders/document-info';
import type { SentOffer } from '@/lib/tenders/sent-offer';
import type { TenderZone } from '@/lib/tenders/zones';
import type { TenderResponseView } from '@/db/repository/tender-response';

/** One line of a tender, as returned by GET /api/tenders/[id] (prices in integer cents, M04-D20). */
export type TenderRow = {
  rowId: string;
  order: number;
  originalOrder: number;
  kind: TenderRowKind;
  number: string | null;
  level: number;
  parentRowId: string | null;
  description: string;
  unit: string | null;
  unitNormalized: string | null;
  quantity: number | null;
  unitPriceExcludingTax: number | null;
  vatRate: number | null;
  sourceRef: { page?: number | null; sheet?: string | null; cell?: string | null; line?: number | null; bbox?: number[]; boxes?: number[][]; quantityPage?: number | null };
  confidence: number;
  issues: TenderIssueCode[];
  editedByUser: boolean;
  hidden: boolean;
  /** v3 I14: why the extraction hid the row (document_header / document_totals / document_conditions). */
  hiddenReason?: string | null;
  /** v3 I24: alerts checked by a person. */
  verified?: boolean;
  option?: boolean;
  mention?: 'pm' | 'included' | null;
  /** Client spec 21 Dec 2026 §2.3 / §2.4. */
  variant?: boolean;
  proposedProduct?: string | null;
  requiresDatasheet?: boolean;
  subtotalKind?: 'carry_forward' | 'carried' | 'total' | null;
  addedByUser?: boolean;
};

/** GET /api/tenders/[id] (toTenderView: no storage key, no extraction snapshot). */
export type TenderDetail = {
  /** Client report 24 Dec 2026 P1-05: prices of the last offer sent; `sentOfferUnlockedAt`: changing them was confirmed. */
  sentOffer?: SentOffer | null;
  sentOfferUnlockedAt?: string | null;
  _id: string;
  title: string;
  clientId: string | null;
  projectId: string | null;
  original: { fileName: string; mimeType: string; sizeBytes: number; sha256: string; pageCount: number | null };
  sourceType: TenderSourceType;
  status: TenderStatus;
  extraction: {
    method: string[];
    progress: number;
    error: string | null;
    attempts: number;
    columnMap: Record<string, unknown> | null;
    removedHeaders: string[];
    ocrMeanConfidence: number | null;
  };
  rows: TenderRow[];
  /** v3 I14: header / totals / conditions found in the document (null for imports made before it existed). */
  documentInfo?: TenderDocumentInfo | null;
  stats?: { rowCount?: number; itemCount?: number; sectionCount?: number; issueCount?: number } | null;
  quoteId: string | null;
  validatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Client spec 21 Dec 2026 §2 (AO): the answer to the general contractor. */
  responseView?: TenderResponseView;
  zones?: TenderZone[];
  pricing?: { adjustmentPercent?: number; vatRate?: number; validityDays?: number; leadTime?: string | null; reservations?: string | null; signatoryName?: string | null; signatoryTitle?: string | null; updatedAt?: string | null } | null;
  pricedFile?: TenderGeneratedFile | null;
  offerLetter?: TenderGeneratedFile | null;
};

export type TenderGeneratedFile = { fileName: string; mimeType: string; sizeBytes: number; generatedAt: string | null; /** Prices changed since the priced file was made. */ stale?: boolean };

type StatusResponse = {
  success: boolean;
  item: { _id: string; status: TenderStatus; progress: number; error: string | null; stats: TenderDetail['stats']; updatedAt: string };
};

/**
 * M04/F1: one tender with its lines. While it is uploaded/queued/extracting, the light status route is polled every
 * 2 s; when the status leaves those states the full tender is reloaded once (rows appear) and polling stops.
 */
export function useTender(id: string | null) {
  // dedupingInterval 0: opening the review or the response screen always refetches, even right after the other one.
  const detail = useSWR<{ success: boolean; tender: TenderDetail }>(id ? `/api/tenders/${id}` : null, fetchJson, { revalidateOnFocus: false, dedupingInterval: 0 });
  const tender = detail.data?.tender ?? null;
  // The editors copy the rows once: they must start from data fetched after this screen opened, not from the cache
  // left by the other screen (stale negotiated prices could be saved back — browser re-test 22 Dec).
  // initial → validating → fresh, adjusted during render; once fresh it stays fresh (a later reload keeps the editor).
  const [loadPhase, setLoadPhase] = useState<'initial' | 'validating' | 'fresh'>('initial');
  if (loadPhase === 'initial' && detail.isValidating) setLoadPhase('validating');
  else if (loadPhase === 'validating' && !detail.isValidating) setLoadPhase('fresh');
  const fresh = loadPhase === 'fresh';
  const polling = isTenderPolling(tender?.status);
  const status = useSWR<StatusResponse>(id && polling ? `/api/tenders/${id}/status` : null, fetchJson, {
    refreshInterval: TENDER_POLL_MS,
    revalidateOnFocus: false,
    onSuccess: (payload) => {
      if (!isTenderPolling(payload.item.status)) void detail.mutate();
    },
  });
  const live = polling && status.data?.item ? status.data.item : null;
  return {
    tender,
    /** Status/progress of the running extraction (fresher than `tender` while polling). */
    liveStatus: live?.status ?? tender?.status ?? null,
    progress: live?.progress ?? tender?.extraction.progress ?? 0,
    isLoading: detail.isLoading,
    /** True once data fetched since this screen opened has arrived (never the previous screen's cached copy). */
    fresh,
    error: detail.error as ApiError | undefined,
    mutate: detail.mutate,
  };
}
