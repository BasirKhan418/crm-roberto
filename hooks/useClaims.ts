'use client';

import useSWR from 'swr';

import { buildKey, sendBusinessRequest } from '@/hooks/business-query';
import { fileMimeType } from '@/hooks/private-upload';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { ClaimDecision, ClaimDocumentKind, ClaimHistoryKind, ClaimStatus, ClaimType, ClaimVatTreatment } from '@/lib/garage/claims';

/** Garage sector, phase 3: client shapes of /api/claims (db/repository/insurance-claim.ts). Money in cents excl. VAT. */
type Ref = { _id: string; name: string } | null;

export type ClaimListItem = {
  _id: string;
  number: string;
  type: ClaimType;
  status: ClaimStatus;
  client: Ref;
  vehicle: { _id: string; plate: string; label: string | null } | null;
  project: { _id: string; number: string; name: string } | null;
  insurer: Ref;
  claimReference: string | null;
  accidentDate: string | null;
  updatedAt: string | null;
};

export type ClaimHistoryItem = { _id: string; kind: ClaimHistoryKind; at: string; by: Ref; from: string | null; to: string | null; note: string | null; data: Record<string, unknown> | null };

export type ClaimItem = ClaimListItem & {
  policyNumber: string | null;
  accidentPlace: string | null;
  circumstances: string | null;
  thirdParty: { name: string | null; plate: string | null; insurer: string | null; policyNumber: string | null } | null;
  expert: Ref;
  insurerEmail: string | null;
  expertEmail: string | null;
  expertReference: string | null;
  expertiseAt: string | null;
  vatTreatment: ClaimVatTreatment;
  documents: Array<{ documentId: string; kind: ClaimDocumentKind; source: string; addedAt: string }>;
  mediaIds: string[];
  history: ClaimHistoryItem[];
  createdAt: string | null;
  repairAmount?: number | null;
  decision?: { kind: ClaimDecision; decidedAt: string; decidedBy: Ref; approvedAmount: number | null; deductibleAmount: number | null; insurerAmount: number; customerAmount: number; reason: string | null } | null;
  decisionKind?: ClaimDecision | null;
  /** Garage QA report 18 Dec 2026 (G6): the claim's invoices; an invoiced claim cannot be deleted. */
  invoiceNumbers?: string[];
};

export type ClaimInput = {
  type?: ClaimType;
  clientId?: string;
  vehicleId?: string;
  projectId?: string | null;
  insurerId?: string | null;
  policyNumber?: string | null;
  claimReference?: string | null;
  accidentDate?: string | null;
  accidentPlace?: string | null;
  circumstances?: string | null;
  thirdParty?: { name: string | null; plate: string | null; insurer: string | null; policyNumber: string | null } | null;
  expertId?: string | null;
  expertReference?: string | null;
  expertiseAt?: string | null;
  repairAmount?: number | null;
  vatTreatment?: ClaimVatTreatment;
};

export function useClaims(params: { status?: string; q?: string; vehicleId?: string; clientId?: string; contactId?: string; projectId?: string; page?: number; limit?: number }, enabled = true) {
  const key = enabled ? buildKey('/api/claims', { ...params, q: params.q?.trim() || undefined, page: params.page ? String(params.page) : undefined, limit: params.limit ? String(params.limit) : undefined }) : null;
  const query = useSWR<{ success: boolean; items: ClaimListItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } }>(key, fetchJson, { revalidateOnFocus: true, keepPreviousData: true });
  return { claims: query.data?.items ?? null, pagination: query.data?.pagination ?? null, isLoading: query.isLoading, error: query.error as ApiError | undefined, mutate: query.mutate };
}

export function useClaim(id: string | null) {
  const query = useSWR<{ success: boolean; item: ClaimItem }>(id ? `/api/claims/${id}` : null, fetchJson, { revalidateOnFocus: true });
  return { claim: query.data?.item ?? null, isLoading: query.isLoading, error: query.error as ApiError | undefined, mutate: query.mutate };
}

export const createClaim = (body: ClaimInput) => sendBusinessRequest<{ item: ClaimItem }>('/api/claims', 'POST', body);
export const updateClaim = (id: string, body: ClaimInput) => sendBusinessRequest<{ item: ClaimItem }>(`/api/claims/${id}`, 'PATCH', body);
export const deleteClaim = (id: string) => sendBusinessRequest(`/api/claims/${id}`, 'DELETE');
export const moveClaim = (id: string, body: { status: ClaimStatus; note?: string | null }) => sendBusinessRequest<{ item: ClaimItem }>(`/api/claims/${id}/status`, 'POST', body);
export const decideClaim = (id: string, body: { kind: ClaimDecision; repairAmount?: number | null; approvedAmount?: number | null; deductibleAmount?: number | null; reason?: string | null }) =>
  sendBusinessRequest<{ item: ClaimItem }>(`/api/claims/${id}/decision`, 'POST', body);
export const addClaimNote = (id: string, note: string) => sendBusinessRequest<{ item: ClaimItem }>(`/api/claims/${id}/notes`, 'POST', { note });

// ── documents (slice 3.2) ────────────────────────────────────────────────────

export type ClaimDocumentItem = {
  _id: string;
  name: string;
  kind: ClaimDocumentKind;
  source: string;
  /** The kind was suggested from the file and not confirmed yet (phase 5). */
  suggested: boolean;
  fileName: string;
  mimeType: string;
  size: number;
  versionId: string;
  downloadUrl: string;
  addedAt: string;
};

export function useClaimDocuments(id: string | null) {
  const query = useSWR<{ success: boolean; documents: ClaimDocumentItem[]; mediaIds: string[] }>(id ? `/api/claims/${id}/documents` : null, fetchJson, { revalidateOnFocus: true });
  return { documents: query.data?.documents ?? null, mediaIds: query.data?.mediaIds ?? null, isLoading: query.isLoading, error: query.error as ApiError | undefined, mutate: query.mutate };
}

const EMAIL_TYPES: Record<string, string> = { eml: 'message/rfc822', msg: 'application/vnd.ms-outlook' };

/** Declared type of a claim file: e-mail files are often untyped by the browser (.msg especially). */
export function claimFileMimeType(file: Pick<File, 'name' | 'type'>): string {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (EMAIL_TYPES[extension]) return EMAIL_TYPES[extension];
  return fileMimeType(file);
}

type Uploaded = { ok: true; storageKey: string; fileName: string; mimeType: string } | { ok: false; message: string };

/** Presigned PUT of one file for the claim (the storage key only goes back to the server that issued it). */
export async function uploadClaimFile(id: string, file: File): Promise<Uploaded> {
  const mimeType = claimFileMimeType(file);
  const signed = await sendBusinessRequest<{ item: { uploadUrl: string; storageKey: string } }>(`/api/claims/${id}/documents/upload-url`, 'POST', { fileName: file.name, mimeType, size: file.size });
  if (!signed.ok) return { ok: false, message: signed.errors?.[0]?.message ?? signed.message };
  try {
    const response = await fetch(signed.data.item.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: file });
    if (!response.ok) return { ok: false, message: 'garage.claims.documents.uploadFailed' };
  } catch {
    return { ok: false, message: 'garage.claims.documents.uploadFailed' };
  }
  return { ok: true, storageKey: signed.data.item.storageKey, fileName: file.name, mimeType };
}

export const addClaimDocument = (id: string, body: { storageKey: string; fileName: string; mimeType: string; name?: string | null; kind: ClaimDocumentKind | 'auto' }) =>
  sendBusinessRequest<{ item: ClaimItem }>(`/api/claims/${id}/documents`, 'POST', body);
export const setClaimDocumentKind = (id: string, documentId: string, kind: ClaimDocumentKind) =>
  sendBusinessRequest<{ item: ClaimItem }>(`/api/claims/${id}/documents/${documentId}`, 'PATCH', { kind });
export const importClaimEmail = (id: string, body: { storageKey: string; fileName: string; mimeType: string }) =>
  sendBusinessRequest<{ item: ClaimItem; imported: { attachments: number; skipped: number } }>(`/api/claims/${id}/emails`, 'POST', body);
export const setClaimMedia = (id: string, mediaIds: string[]) => sendBusinessRequest<{ item: ClaimItem }>(`/api/claims/${id}/media`, 'PUT', { mediaIds });

// ── settings (slice 3.3) ─────────────────────────────────────────────────────

export function useClaimSettings(enabled = true) {
  const query = useSWR<{ success: boolean; settings: { vatTreatment: ClaimVatTreatment } }>(enabled ? '/api/claims/settings' : null, fetchJson);
  return { settings: query.data?.settings ?? null, mutate: query.mutate };
}
export const saveClaimSettings = (body: { vatTreatment: ClaimVatTreatment }) => sendBusinessRequest<{ settings: { vatTreatment: ClaimVatTreatment } }>('/api/claims/settings', 'PUT', body);

// ── sending (slice 3.4) ──────────────────────────────────────────────────────

export type ClaimSendBody = { recipient: 'insurer' | 'expert' | 'other'; to: string[]; documentIds: string[]; message?: string | null; expiresInHours: number; attach: boolean; locale?: 'en' | 'fr' };
export const sendClaimDocuments = (id: string, body: ClaimSendBody) =>
  sendBusinessRequest<{ item: ClaimItem; sent: { recipients: number; documents: number; attached: boolean } }>(`/api/claims/${id}/send`, 'POST', body);

// ── payment allocation (slice 3.5) ───────────────────────────────────────────

export type ClaimPayerRow = {
  payer: 'insurer' | 'customer';
  client: Ref;
  lines: Array<{ kind: string; amountExclVat: number; vatRate: number }>;
  allocated: number;
  invoice: { _id: string; invoiceNumber: string; status: string; totalIncludingTax: number } | null;
  received: number;
  outstanding: number;
};
export type ClaimBilling = {
  vatRate: number;
  vatTreatment: ClaimVatTreatment;
  repairAmount: number | null;
  decided: boolean;
  payers: ClaimPayerRow[];
  totals: { allocated: number; invoiced: number; received: number; outstanding: number };
};

export function useClaimBilling(id: string | null) {
  const query = useSWR<{ success: boolean; item: ClaimBilling }>(id ? `/api/claims/${id}/billing` : null, fetchJson, { revalidateOnFocus: true });
  return { billing: query.data?.item ?? null, isLoading: query.isLoading, error: query.error as ApiError | undefined, mutate: query.mutate };
}
/** Garage QA report 18 Dec 2026 (G8): what « Facturer » will create (GET /api/claims/[id]/invoices/preview). */
export type ClaimInvoicePreview = {
  payer: 'insurer' | 'customer';
  recipient: { name: string; address: string | null; email: string | null; vatNumber: string | null };
  insured: string | null;
  vehicle: string | null;
  subject: string;
  dueDate: string | null;
  lines: Array<{ name: string; totalExcludingTax: number; vatRate: number; vatAmount: number; totalIncludingTax: number }>;
  totals: { totalExcludingTax: number; totalVat: number; totalIncludingTax: number };
  notes: string | null;
};
export async function previewClaimInvoice(id: string, payer: 'insurer' | 'customer', locale: 'en' | 'fr'): Promise<{ ok: true; item: ClaimInvoicePreview } | { ok: false; message: string }> {
  try {
    const response = await fetch(`/api/claims/${id}/invoices/preview?${new URLSearchParams({ payer, locale })}`);
    const payload = (await response.json().catch(() => ({}))) as { item?: ClaimInvoicePreview; message?: string };
    return response.ok && payload.item ? { ok: true, item: payload.item } : { ok: false, message: payload.message ?? `HTTP ${response.status}` };
  } catch {
    return { ok: false, message: 'common.genericErrorRefresh' };
  }
}
export const invoiceClaimPayer = (id: string, payer: 'insurer' | 'customer', locale?: 'en' | 'fr') =>
  sendBusinessRequest<{ item: { invoiceId: string; invoiceNumber: string; claim: ClaimItem } }>(`/api/claims/${id}/invoices`, 'POST', { payer, locale });
