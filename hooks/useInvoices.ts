'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import type { InvoiceSendState } from '@/lib/invoices/send-state';

export type InvoiceStatus = 'draft' | 'unpaid' | 'partial_paid' | 'paid' | 'overdue';
export type InvoiceStatusFilter = 'all' | InvoiceStatus;
export type InvoiceSort = 'number_desc' | 'number_asc' | 'date' | 'amount';

export interface InvoiceListItem {
  _id: string;
  customFields?: Record<string, unknown> | null;
  workflowStep?: string | null;
  invoiceNumber: string;
  quoteId?: string | null;
  quoteNumber?: string | null;
  sentAt?: string | null;
  /** Client report 27 Dec 2026: sending status, date and recipient (lib/invoices/send-state.ts). */
  sendState?: InvoiceSendState;
  date: string;
  dueDate?: string | null;
  status: InvoiceStatus;
  totalExcludingTax?: number;
  totalVat?: number;
  totalIncludingTax: number;
  depositPercentage?: number;
  depositAmount?: number | null;
  depositPaidAt?: string | null;
  amountPaid?: number;
  remainingAmount?: number;
  /** null for a credit note (nothing to pay). */
  paymentProgressPercent?: number | null;
  projectId?: string | null;
  recurrence?: {
    isActive?: boolean;
  };
  reminderState?: {
    level?: number | null;
    lastSentAt?: string | null;
    nextScheduledAt?: string | null;
    isPaused?: boolean;
    formalNoticeSentAt?: string | null;
  };
  clientId: string;
  clientSnapshot: {
    fullName: string;
    email?: string | null;
    address?: string | null;
    addressDetails?: { streetNumber?: string | null; streetName?: string | null; postalCode?: string | null; city?: string | null; country?: string | null } | null;
  };
  /** M07 (additive): absent = standard; project invoices, credit notes and credited invoices are immutable. */
  invoiceKind?: 'standard' | 'advance' | 'progress' | 'final' | 'credit_note' | null;
  creditedAmountExclTax?: number | null;
  creditedAmountInclTax?: number | null;
}

interface InvoicesApiResponse {
  success: boolean;
  message?: string;
  data?: InvoiceListItem[];
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  totals?: Partial<InvoiceListTotals>;
}

/**
 * Client report 18 Dec 2026 (I15): totals of the WHOLE filtered list (every page), computed by the server with the
 * aggregation of the KPI cards. Credit notes count negative; drafts are in no amount.
 */
export interface InvoiceListTotals {
  documents: number;
  invoices: number;
  totalHT: number;
  totalVat: number;
  totalTTC: number;
  totalPaid: number;
  totalDue: number;
}

const initialTotals: InvoiceListTotals = { documents: 0, invoices: 0, totalHT: 0, totalVat: 0, totalTTC: 0, totalPaid: 0, totalDue: 0 };

interface InvoicesPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface UseInvoicesOptions {
  clientId?: string;
  /** Billed to this contact, or sent for its projects to someone else (360° profile). */
  contactId?: string;
  /** M02: extra query string appended as-is (custom-field filters `cf.<key>=…`). */
  extraQuery?: string;
}

const initialPagination: InvoicesPagination = {
  page: 1,
  limit: 10,
  total: 0,
  totalPages: 0,
};

export function useInvoices(
  filter: InvoiceStatusFilter = 'all',
  search = '',
  sort: InvoiceSort = 'number_desc',
  page = 1,
  limit = 10,
  options?: UseInvoicesOptions
) {
  const [invoices, setInvoices] = useState<InvoiceListItem[]>([]);
  const [pagination, setPagination] = useState<InvoicesPagination>(initialPagination);
  const [totals, setTotals] = useState<InvoiceListTotals>(initialTotals);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('limit', String(limit));
    params.set('sort', sort);

    if (filter !== 'all') {
      params.set('status', filter);
    }

    // Keep unpaid / partial_paid filters mutually exclusive with overdue, so
    // the list matches the sidebar badges and the "Overdue" tab.
    if (filter === 'unpaid' || filter === 'partial_paid') {
      params.set('excludeOverdue', 'true');
    }
    // Client report 17 Dec 2026 (I15): "Impayées" lists what the "Impayées" card counts (partially paid included).
    if (filter === 'unpaid') {
      params.set('includePartial', 'true');
    }

    const normalizedSearch = search.trim();
    if (normalizedSearch) {
      params.set('search', normalizedSearch);
    }

    if (options?.clientId) {
      params.set('clientId', options.clientId);
    }

    if (options?.contactId) {
      params.set('contactId', options.contactId);
    }

    for (const [name, value] of new URLSearchParams(options?.extraQuery ?? '').entries()) params.set(name, value);

    return params.toString();
  }, [filter, search, sort, page, limit, options?.clientId, options?.contactId, options?.extraQuery]);

  const latestQuery = useRef(query);
  useEffect(() => {
    latestQuery.current = query;
  }, [query]);

  /** `background`: refresh the rows in place, without the loading state (a send in progress is followed this way). */
  const fetchInvoices = useCallback(async (options?: { background?: boolean }) => {
    const background = options?.background === true;
    if (!background) {
      setLoading(true);
      setError(null);
    }

    try {
      const response = await fetch(`/api/invoices?${query}`, { cache: 'no-store' });
      const payload = (await response.json()) as InvoicesApiResponse;

      if (!response.ok || !payload.success) {
        throw new Error(localizeServerMessage(payload.message || 'Failed to load invoices'));
      }

      if (background && latestQuery.current !== query) return;
      setInvoices(payload.data ?? []);
      setPagination(payload.pagination ?? { ...initialPagination, page, limit });
      setTotals({ ...initialTotals, ...(payload.totals ?? {}) });
    } catch (fetchError) {
      if (background) return;
      setInvoices([]);
      setPagination((prev) => ({ ...prev, total: 0, totalPages: 0 }));
      setTotals(initialTotals);
      setError(fetchError instanceof Error ? fetchError.message : 'Failed to load invoices');
    } finally {
      if (!background) setLoading(false);
    }
  }, [query, page, limit]);

  useEffect(() => {
    fetchInvoices();
  }, [fetchInvoices]);

  // Client report 27 Dec 2026: the sending status changes on its own while an e-mail is leaving (sent by the worker).
  const sendRunning = invoices.some((invoice) => invoice.sendState?.status === 'sending');
  useEffect(() => {
    if (!sendRunning) return;
    const timer = window.setInterval(() => void fetchInvoices({ background: true }), 4000);
    return () => window.clearInterval(timer);
  }, [sendRunning, fetchInvoices]);

  return {
    invoices,
    pagination,
    totals,
    loading,
    error,
    refetch: fetchInvoices,
  };
}
