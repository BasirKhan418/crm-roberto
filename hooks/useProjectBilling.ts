'use client';

import useSWR from 'swr';
import { clientAddressMissing } from '@/lib/invoices/mandatory';

import { sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { BillingRequest } from '@/lib/construction/billing-ui';

/**
 * M07/F3: project billing (GET /api/projects/[id]/billing/summary, db/repository/project-billing.ts BillingSummary).
 * Every amount is integer cents computed on the server (lib/construction/project-finance.ts). The route answers 403
 * without projectFinancials:view, so the Billing tab is only mounted for users who have it (never "€0.00").
 */
export type ScheduleEntryView = {
  _id: string;
  type: 'advance' | 'progress' | 'final' | 'fixed';
  mode: 'percent' | 'fixed' | 'from_progress';
  value: number | null;
  label: string | null;
  plannedDate: string;
  /** Client report 18 Dec 2026 (B5): 'closed' = still open when the final invoice was issued (nothing left to invoice). */
  status: 'planned' | 'proposed' | 'issued' | 'skipped' | 'closed';
  proposedAt: string | null;
  invoiceId: string | null;
  invoiceNumber?: string | null;
  closedByInvoiceId?: string | null;
  closedByInvoiceNumber?: string | null;
  autoPropose: boolean;
};

export type ScheduleView = {
  advanceRecoveryMode: 'prorata' | 'final';
  /** Test report C6: retenue de garantie (percent of each progress / final invoice incl. VAT, 0 = none). */
  retentionPercent?: number;
  retentionReleaseDate?: string | null;
  /** Client spec 21 Dec 2026 §4.1: duration after the PV de réception, mode, bank guarantee, computed release. */
  retentionMonths?: number | null;
  retentionMode?: RetentionMode;
  bankGuarantee?: BankGuaranteeView | null;
  receptionDate?: string | null;
  retentionRelease?: { releaseDay: string | null; basis: RetentionReleaseBasis };
  entries: ScheduleEntryView[];
  updatedAt: string | null;
};

export type RetentionMode = 'retention' | 'bank_guarantee';
export type RetentionReleaseBasis = 'reception' | 'awaitingReception' | 'fixedDate' | 'none';
export type BankGuaranteeView = { number: string | null; bank: string | null; amount: number | null; expiryDate: string | null; documentId: string | null; documentName: string | null; documentUrl: string | null };
export type BankGuaranteeInput = { number: string | null; bank: string | null; amount: number | null; expiryDate: string | null; documentId: string | null };

export type BillingInvoiceRow = {
  id: string;
  number: string;
  kind: string;
  date: string;
  ht: number;
  ttc: number;
  status: string;
  paid: number;
  credited: number;
  retention?: { percent: number; amount: number; releasedAt: string | null } | null;
};
export type BillingCreditNoteRow = { id: string; number: string; date: string; ht: number; ttc: number; originalInvoiceId: string | null; reason: string | null };

export type BillingSummary = {
  C0: number;
  A: number;
  CT: number;
  W: number;
  ADV: number;
  WB: number;
  REC: number;
  I: number;
  INV_TTC: number;
  PAID: number;
  OUT: number;
  R: number;
  WNI: number;
  percentComplete: number;
  perWorkItem: Array<{ workItemId: string; contractValue: number; completedValue: number; invoicedValue: number; notInvoicedValue: number }>;
  invoices: BillingInvoiceRow[];
  creditNotes: BillingCreditNoteRow[];
  schedule: ScheduleView;
  /** Test report C6: the project's retenue de garantie (cents). */
  retention?: {
    percent: number;
    releaseDate: string | null;
    withheld: number;
    released: number;
    total: number;
    months?: number | null;
    basis?: RetentionReleaseBasis;
    mode?: RetentionMode;
    receptionDate?: string | null;
  };
};

export type BillingProgressLine = {
  workItemId: string;
  number: string | null;
  description: string;
  unit: string | null;
  contractQuantity: number;
  unitPriceExclTax: number;
  vatRate: number;
  previousQuantity: number;
  cumulativeQuantity: number;
  thisQuantity: number;
  cumulativePercent: number;
  thisAmountExclTax: number;
};

export type VatPart = { vatRate: number; amountExclTax: number; vatAmount: number };
export type InvoiceTotals = { totalExcludingTax: number; totalVat: number; totalIncludingTax: number };

/** POST …/billing/preview item (db/repository/project-billing.ts BillingDraft). */
export type BillingDraft = {
  kind: 'advance' | 'progress' | 'final' | 'full';
  invoiceKind: 'advance' | 'progress' | 'final';
  totals: InvoiceTotals;
  vatByRate: VatPart[];
  lineItems: Array<{ name: string; quantity: number; unitPriceExcludingTax: number; vatRate: number; totalExcludingTax: number; number: string | null; unit: string | null }>;
  progressLines: BillingProgressLine[];
  advanceRecovery: { amountExclTax: number; vatByRate: VatPart[] };
  advanceSettings: { mode: 'percent' | 'fixed'; value: number; baseContractTotal: number } | null;
  workBilled: number;
  warnings: Array<{ code: string; workItemId: string; previousQuantity: number; cumulativeQuantity: number }>;
  after: { C0: number; A: number; CT: number; I: number; R: number };
  recoveryMode: 'prorata' | 'final';
  /** Test report C6: retenue de garantie withheld on this invoice and the net the client pays now (null when none). */
  retention?: { percent: number; amount: number; netToPay: number } | null;
};

export type IssueBody = BillingRequest & {
  date?: string;
  dueDate?: string;
  subject?: string;
  notes?: string | null;
  recipients?: string[];
  cc?: string[];
  send?: boolean;
  scheduleEntryId?: string;
};

export type IssueResult = {
  item: { _id: string; invoiceNumber: string; invoiceKind: string; totals: InvoiceTotals };
  send: { ok: boolean; delivery?: 'sent' | 'queued'; to?: string[]; cc?: string[]; message?: string } | null;
};

/** GET /api/invoices/[id]/credit-note/preview. */
export type CreditNoteContext = {
  invoiceId: string;
  invoiceNumber: string;
  invoiceKind: string;
  totalExcludingTax: number;
  creditedAmountExclTax: number;
  availableExclTax: number;
  lines: Array<{ workItemId: string; number: string | null; description: string; unit: string | null; billedQuantity: number; creditableQuantity: number }>;
};

/** POST /api/invoices/[id]/credit-note/preview item. */
export type CreditNotePreview = {
  amountExclTax: number;
  totals: InvoiceTotals;
  vatByRate: VatPart[];
  quantityReductions: Array<{ workItemId: string; quantity: number }>;
  progressLines: BillingProgressLine[];
};

export type CreditNoteBody = { amountExclTax?: number; lines?: Array<{ workItemId: string; quantity: number }>; reason?: string; notes?: string | null };

export function billingSummaryKey(projectId: string): string {
  return `/api/projects/${projectId}/billing/summary`;
}

/** The project's billing summary (KPIs, invoices, credit notes, schedule). Pass null to skip the request. */
export function useProjectBilling(projectId: string | null) {
  const key = projectId ? billingSummaryKey(projectId) : null;
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: BillingSummary }>(key, fetchJson, { revalidateOnFocus: false });
  return { summary: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** The credit-note dialog's context of one invoice. */
export function useCreditNoteContext(invoiceId: string | null) {
  const key = invoiceId ? `/api/invoices/${invoiceId}/credit-note/preview` : null;
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: CreditNoteContext }>(key, fetchJson, { revalidateOnFocus: false });
  return { context: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** The client's email (billing email first, like the server's default recipient); null when unknown / not readable. */
type ClientContact = {
  email?: string | null;
  billingEmail?: string | null;
  address?: string | null;
  addressDetails?: { street?: string | null; streetName?: string | null; postalCode?: string | null; city?: string | null } | null;
};

/** The billed client's e-mail (default recipient) and whether it has a postal address (client report I8). */
export function useClientBillingContact(clientId: string | null): { email: string | null; hasAddress: boolean | null } {
  const key = clientId ? `/api/clients/${clientId}` : null;
  const { data } = useSWR<{ data?: { client?: ClientContact } }>(key, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  const client = data?.data?.client;
  const email = (client?.billingEmail || client?.email || '').trim().toLowerCase();
  // Client report 17 Dec 2026 (I8): one rule for every invoice screen (lib/invoices/mandatory).
  const hasAddress = client ? !clientAddressMissing(client) : null;
  return { email: email || null, hasAddress };
}

export function useClientEmail(clientId: string | null) {
  return useClientBillingContact(clientId).email;
}

export function previewBilling(projectId: string, body: BillingRequest) {
  return sendBusinessRequest<{ success: boolean; item: BillingDraft }>(`/api/projects/${projectId}/billing/preview`, 'POST', body);
}

export function issueBilling(projectId: string, body: IssueBody) {
  return sendBusinessRequest<{ success: boolean } & IssueResult>(`/api/projects/${projectId}/billing/issue`, 'POST', body);
}

export function previewCreditNote(invoiceId: string, body: CreditNoteBody) {
  return sendBusinessRequest<{ success: boolean; item: CreditNotePreview }>(`/api/invoices/${invoiceId}/credit-note/preview`, 'POST', body);
}

export function issueCreditNote(invoiceId: string, body: CreditNoteBody) {
  return sendBusinessRequest<{ success: boolean; item: { _id: string; invoiceNumber: string; totals: InvoiceTotals } }>(`/api/invoices/${invoiceId}/credit-note`, 'POST', body);
}

export type ScheduleEntryInput = { _id?: string; type: ScheduleEntryView['type']; mode: ScheduleEntryView['mode']; value: number | null; label?: string | null; plannedDate: string; autoPropose?: boolean };

export function saveSchedule(
  projectId: string,
  body: {
    advanceRecoveryMode?: 'prorata' | 'final';
    retentionPercent?: number;
    retentionReleaseDate?: string | null;
    retentionMonths?: number | null;
    retentionMode?: RetentionMode;
    bankGuarantee?: BankGuaranteeInput | null;
    entries: ScheduleEntryInput[];
  }
) {
  return sendBusinessRequest<{ success: boolean; item: ScheduleView }>(`/api/projects/${projectId}/billing/schedule`, 'PUT', body);
}

export function skipScheduleEntry(projectId: string, entryId: string) {
  return sendBusinessRequest<{ success: boolean; item: ScheduleView }>(`/api/projects/${projectId}/billing/schedule/${entryId}/skip`, 'POST');
}

/** Test report C6: releases the project's retenue de garantie (it becomes due on its invoices). */
export function releaseRetention(projectId: string) {
  return sendBusinessRequest<{ success: boolean; item: { released: number; amount: number; invoiceIds: string[] } }>(`/api/projects/${projectId}/billing/retention/release`, 'POST');
}

/** Client spec 21 Dec 2026 §4.1: « Demander la libération » — the prepared e-mail to the client (À + Cc). */
export function requestRetentionRelease(projectId: string, body: { to: string; cc: string[]; subject: string; message: string }) {
  return sendBusinessRequest<{ success: boolean; item: { sendId: string } }>(`/api/projects/${projectId}/billing/retention/request-release`, 'POST', body);
}
