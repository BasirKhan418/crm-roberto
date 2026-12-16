/**
 * Client report B2: one rule for "who receives mail about this invoice" (reminders, formal notices, cron passes).
 *
 * The invoice snapshot is frozen at issue time, so a client whose e-mail was added later, or an invoice sent to an
 * address typed in the send dialog, left reminders with no recipient ("L'e-mail du client est obligatoire").
 * Order: an address typed for this send → the address the invoice was last sent to → the client's current billing
 * e-mail → the client's current e-mail → the snapshot e-mail.
 */
import mongoose from 'mongoose';

import Client from '@/db/models/Client';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type InvoiceRecipientSource = {
  clientId?: mongoose.Types.ObjectId | string | null;
  companyId?: mongoose.Types.ObjectId | string | null;
  userId?: mongoose.Types.ObjectId | string | null;
  recipients?: string[] | null;
  sendHistory?: Array<{ sentAt?: Date | string | null; to?: string[] | null }> | null;
  clientSnapshot?: { email?: string | null } | null;
};

/** Fields to add to an Invoice `.select()` so resolveInvoiceRecipientEmail has what it needs. */
export const INVOICE_RECIPIENT_FIELDS = 'clientId companyId userId recipients sendHistory clientSnapshot';

const clean = (value: string | null | undefined) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && EMAIL_REGEX.test(text) ? text : '';
};

function lastSentTo(invoice: InvoiceRecipientSource): string {
  const history = [...(invoice.sendHistory ?? [])].sort((a, b) => new Date(b.sentAt ?? 0).getTime() - new Date(a.sentAt ?? 0).getTime());
  for (const entry of history) {
    const found = (entry.to ?? []).map(clean).find(Boolean);
    if (found) return found;
  }
  return (invoice.recipients ?? []).map(clean).find(Boolean) ?? '';
}

/** The e-mail to use, or '' when none is known (the caller asks the user to type one). */
export async function resolveInvoiceRecipientEmail(invoice: InvoiceRecipientSource, override?: string | null): Promise<string> {
  const typed = clean(override);
  if (typed) return typed;
  const sent = lastSentTo(invoice);
  if (sent) return sent;
  if (invoice.clientId && mongoose.Types.ObjectId.isValid(String(invoice.clientId))) {
    const scope: Record<string, unknown> = invoice.companyId
      ? { companyId: new mongoose.Types.ObjectId(String(invoice.companyId)) }
      : invoice.userId
        ? { user: new mongoose.Types.ObjectId(String(invoice.userId)) }
        : {};
    const client = await Client.findOne({ _id: new mongoose.Types.ObjectId(String(invoice.clientId)), ...scope })
      .select('billingEmail email')
      .lean<{ billingEmail?: string | null; email?: string | null } | null>();
    const current = clean(client?.billingEmail) || clean(client?.email);
    if (current) return current;
  }
  return clean(invoice.clientSnapshot?.email);
}

export function isValidRecipientEmail(value: string | null | undefined): boolean {
  return Boolean(clean(value));
}
