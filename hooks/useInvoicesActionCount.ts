'use client';

import { useEffect, useState } from 'react';

export interface InvoicesActionCount {
  allCount: number;
  unpaidCount: number;
  partialPaidCount: number;
  paidCount: number;
  overdueCount: number;
  /** Client report 17 Dec 2026 (I8): drafts (not issued yet). */
  draftCount: number;
}

interface UseInvoicesActionCountOptions {
  clientId?: string;
  /** Billed to this contact or sent for its projects to someone else: the filter of the client profile list. */
  contactId?: string;
}

export function useInvoicesActionCount(refreshKey = 0, options?: UseInvoicesActionCountOptions): InvoicesActionCount {
  const [counts, setCounts] = useState<InvoicesActionCount>({
    allCount: 0,
    unpaidCount: 0,
    partialPaidCount: 0,
    paidCount: 0,
    overdueCount: 0,
    draftCount: 0,
  });

  useEffect(() => {
    let cancelled = false;

    async function fetchCounts() {
      try {
        // Client report 18 Dec 2026 (I15): every counter asks the list API for its bucket (the filters the cards
        // use), with the same client filter as the list it sits above.
        const clientQuery =
          '&countOnly=true' +
          (options?.clientId ? `&clientId=${encodeURIComponent(options.clientId)}` : '') +
          (options?.contactId ? `&contactId=${encodeURIComponent(options.contactId)}` : '');
        const [allRes, unpaidRes, partialRes, paidRes, overdueRes, draftRes] = await Promise.all([
          fetch(`/api/invoices?limit=1${clientQuery}`, { cache: 'no-store' }),
          fetch(`/api/invoices?status=unpaid&includePartial=true&excludeOverdue=true&limit=1${clientQuery}`, { cache: 'no-store' }),
          fetch(`/api/invoices?status=partial_paid&excludeOverdue=true&limit=1${clientQuery}`, { cache: 'no-store' }),
          fetch(`/api/invoices?status=paid&limit=1${clientQuery}`, { cache: 'no-store' }),
          fetch(`/api/invoices?status=overdue&limit=1${clientQuery}`, { cache: 'no-store' }),
          fetch(`/api/invoices?status=draft&limit=1${clientQuery}`, { cache: 'no-store' }),
        ]);

        if (cancelled) return;

        const allPayload = allRes.ok ? ((await allRes.json()) as { pagination?: { total?: number } }) : null;
        const unpaidPayload = unpaidRes.ok ? ((await unpaidRes.json()) as { pagination?: { total?: number } }) : null;
        const partialPayload = partialRes.ok ? ((await partialRes.json()) as { pagination?: { total?: number } }) : null;
        const paidPayload = paidRes.ok ? ((await paidRes.json()) as { pagination?: { total?: number } }) : null;
        const overduePayload = overdueRes.ok ? ((await overdueRes.json()) as { pagination?: { total?: number } }) : null;
        const draftPayload = draftRes.ok ? ((await draftRes.json()) as { pagination?: { total?: number } }) : null;

        if (!cancelled) {
          setCounts({
            allCount: allPayload?.pagination?.total ?? 0,
            unpaidCount: unpaidPayload?.pagination?.total ?? 0,
            partialPaidCount: partialPayload?.pagination?.total ?? 0,
            paidCount: paidPayload?.pagination?.total ?? 0,
            overdueCount: overduePayload?.pagination?.total ?? 0,
            draftCount: draftPayload?.pagination?.total ?? 0,
          });
        }
      } catch {
        // Keep previous counts on transient network errors.
      }
    }

    void fetchCounts();
    const intervalId = window.setInterval(fetchCounts, 30_000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [refreshKey, options?.clientId, options?.contactId]);

  return counts;
}
