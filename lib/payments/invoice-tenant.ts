import mongoose from 'mongoose';
import type Stripe from 'stripe';

import Invoice from '@/db/models/Invoice';
import { resolveRecordCompanyId } from '@/db/repository/company-owner';
import { loadTenantScope } from '@/lib/company-scope';
import { scopedFilter, toObjectId, type TenantScope } from '@/lib/tenant';

type IdLike = string | mongoose.Types.ObjectId;

/**
 * M01: tenant scope of an invoice loaded by a public-token / webhook / background flow.
 * The company comes from the invoice itself (or, for a legacy invoice without companyId,
 * from its owner user). Returns null when no company can be resolved (treat as not found).
 */
export async function resolveInvoiceTenantScope(invoice: {
  companyId?: IdLike | null;
  userId?: IdLike | null;
}): Promise<TenantScope | null> {
  const companyId = await resolveRecordCompanyId({ companyId: invoice.companyId ?? null, userId: invoice.userId ?? null });
  return companyId ? loadTenantScope(companyId) : null;
}

/**
 * Filter for the invoice of a Stripe Checkout session. The session is the token record (00-GROUND-RULES
 * §3.9): its metadata is written by our server (pay/[token], stripe/checkout) and reaches us either
 * signature-verified (webhook) or straight from the Stripe API (confirm), never from request input.
 * - `metadata.companyId` (sessions created since M01) → `{ _id, ...company scope }`;
 * - sessions created before M01 carry no companyId: the company is taken from the referenced invoice
 *   record itself (like any token flow), then the filter is the same company-scoped one.
 * Returns null when the invoice id is missing/invalid or no company can be resolved.
 */
export async function checkoutSessionInvoiceFilter(
  session: Pick<Stripe.Checkout.Session, 'metadata'>
): Promise<Record<string, unknown> | null> {
  const invoiceId = toObjectId(session.metadata?.invoiceId?.trim() ?? null);
  if (!invoiceId) return null;

  let companyId = toObjectId(session.metadata?.companyId?.trim() ?? null);
  if (!companyId) {
    const owner = await Invoice.findOne({ _id: invoiceId })
      .select('companyId userId')
      .lean<{ companyId?: mongoose.Types.ObjectId | null; userId?: mongoose.Types.ObjectId | null } | null>();
    companyId = owner ? await resolveRecordCompanyId({ companyId: owner.companyId ?? null, userId: owner.userId ?? null }) : null;
  }
  if (!companyId) return null;

  return scopedFilter(await loadTenantScope(companyId), 'userId', { _id: invoiceId });
}

/** Loads the invoice document of a checkout session (see checkoutSessionInvoiceFilter). */
export async function findInvoiceForCheckoutSession(session: Pick<Stripe.Checkout.Session, 'metadata'>) {
  const filter = await checkoutSessionInvoiceFilter(session);
  return filter ? Invoice.findOne(filter) : null;
}
