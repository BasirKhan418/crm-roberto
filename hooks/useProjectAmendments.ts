'use client';

import useSWR from 'swr';

import { buildKey, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { AmendmentLineAction, AmendmentStatus } from '@/lib/construction/constants';
import type { AmendmentLineBody } from '@/lib/construction/ui-amendments';

/**
 * M07/F2: amendments of a project (M07/B4 API). Money keys (line prices / totals, totals,
 * contractTotalsBefore / After, contractPreview) are ABSENT without projectFinancials:view: render only what is there.
 *  - useProjectAmendments: GET /api/projects/[id]/amendments?status&limit (newest first);
 *  - useAmendment: GET …/amendments/[amendmentId]?include=contractPreview (server dry run of the contract impact);
 *  - actions: report (field staff), create (manager draft), PATCH (lines re-priced by the server; the response carries
 *    the new totals + contract preview), send, cancel, reopen, delete.
 */
export type AmendmentLineView = {
  _id: string;
  action: AmendmentLineAction;
  workItemId: string | null;
  number: string | null;
  description: string;
  unit: string | null;
  quantityDelta: number;
  originalQuantity: number | null;
  quantityBefore: number | null;
  quantityAfter: number | null;
  unitPriceExclTax?: number;
  vatRate?: number;
  totalExclTax?: number;
  vatAmount?: number;
  totalInclTax?: number;
};

type Contract = { exclTax: number | null; inclTax: number | null };

export type AmendmentView = {
  _id: string;
  projectId: string;
  number: string | null;
  title: string;
  description: string | null;
  origin: string;
  status: AmendmentStatus;
  reportedBy: { _id: string; name: string } | null;
  reportMediaIds: string[];
  suggestedLines: Array<{ description: string; unit: string | null; quantity: number | null; unitPriceExclTax?: number | null; catalogueItemId: string | null; workItemId: string | null }>;
  lines: AmendmentLineView[];
  validUntil: string | null;
  sentAt: string | null;
  sentTo: string[];
  signing: { decision: 'accepted' | 'refused' | null; signerName: string | null; signedAt: string | null; refusalReason: string | null; tokenExpiresAt: string | null };
  hasPdf: boolean;
  hasSignedPdf: boolean;
  pdfUrl: string | null;
  signedPdfUrl: string | null;
  appliedAt: string | null;
  cancelledAt: string | null;
  invoiceId: string | null;
  createdBy: { _id: string; name: string } | null;
  createdAt: string | null;
  updatedAt: string | null;
  allowedActions: string[];
  totals?: { netExclTax: number; vat: number; netInclTax: number };
  contractTotalsBefore?: Contract;
  contractTotalsAfter?: Contract;
};

export type ContractPreview = { before: { exclTax: number; inclTax: number }; after: { exclTax: number; inclTax: number } } | null;

type ListResponse = { success: boolean; items: AmendmentView[]; pagination: { total: number } };
type OneResponse = { success: boolean; item: AmendmentView; contractPreview?: ContractPreview };

export const amendmentsKey = (projectId: string | null, status?: string | null) => (projectId ? buildKey(`/api/projects/${projectId}/amendments`, { status: status || null, limit: 100 }) : null);
export const amendmentKey = (projectId: string | null, amendmentId: string | null) => (projectId && amendmentId ? `/api/projects/${projectId}/amendments/${amendmentId}?include=contractPreview` : null);

export function useProjectAmendments(projectId: string | null, status?: string | null) {
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(amendmentsKey(projectId, status), fetchJson, { revalidateOnFocus: false });
  return { items: data?.items ?? null, total: data?.pagination.total ?? 0, isLoading, error: error as ApiError | undefined, mutate };
}

export function useAmendment(projectId: string | null, amendmentId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<OneResponse>(amendmentKey(projectId, amendmentId), fetchJson, { revalidateOnFocus: false });
  return { item: data?.item ?? null, contractPreview: data?.contractPreview, isLoading, error: error as ApiError | undefined, mutate };
}

export function reportAmendment(projectId: string, body: { title: string; description?: string | null; mediaIds?: string[]; suggestedLines?: Array<{ description: string; unit?: string; quantity?: number; unitPriceExclTax?: number; catalogueItemId?: string; workItemId?: string }> }) {
  return sendBusinessRequest<{ item: AmendmentView }>(`/api/projects/${projectId}/amendments/report`, 'POST', body);
}

export function createAmendment(projectId: string, body: { title: string; description?: string | null; origin?: 'customer_request' | 'manager' }) {
  return sendBusinessRequest<{ item: AmendmentView }>(`/api/projects/${projectId}/amendments`, 'POST', body);
}

/**
 * PATCH with the server's `field` kept on failures: a 409 such as "removal exceeding the uninvoiced quantity" names the
 * offending line (`lines.<i>.quantityDelta`) at the top level of the body, not in `errors`.
 */
export async function patchAmendment(
  projectId: string,
  amendmentId: string,
  body: { title?: string; description?: string | null; lines?: AmendmentLineBody[]; validUntil?: string | null }
): Promise<{ ok: true; data: OneResponse } | { ok: false; status: number; message: string; errors?: Array<{ field: string; message: string }> }> {
  try {
    const response = await fetch(`/api/projects/${projectId}/amendments/${amendmentId}?include=contractPreview`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const payload = (await response.json().catch(() => ({}))) as OneResponse & { message?: string; field?: string; errors?: Array<{ field: string; message: string }> };
    if (response.ok) return { ok: true, data: payload };
    const errors = payload.errors ?? (payload.field && payload.message ? [{ field: payload.field, message: payload.message }] : undefined);
    return { ok: false, status: response.status, message: payload.message ?? `HTTP ${response.status}`, errors };
  } catch {
    return { ok: false, status: 0, message: 'common.genericErrorRefresh' };
  }
}

export function sendAmendment(projectId: string, amendmentId: string, body: { recipients?: string[]; message?: string | null; validUntil?: string | null }) {
  return sendBusinessRequest<{ item: AmendmentView }>(`/api/projects/${projectId}/amendments/${amendmentId}/send`, 'POST', body);
}

export function amendmentAction(projectId: string, amendmentId: string, action: 'cancel' | 'reopen') {
  return sendBusinessRequest<{ item: AmendmentView }>(`/api/projects/${projectId}/amendments/${amendmentId}/${action}`, 'POST');
}

export function deleteAmendment(projectId: string, amendmentId: string) {
  return sendBusinessRequest(`/api/projects/${projectId}/amendments/${amendmentId}`, 'DELETE');
}

/** Garage sector: invoice an accepted additional-work amendment (201 { item: { invoiceId, invoiceNumber } }). */
export function invoiceAmendment(projectId: string, amendmentId: string) {
  return sendBusinessRequest<{ item: { invoiceId: string; invoiceNumber: string } }>(`/api/projects/${projectId}/amendments/${amendmentId}/invoice`, 'POST', {});
}
