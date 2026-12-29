/**
 * Client spec 21 Dec 2026 §1.3 (G3) — the multi-recipient send window, used for quotes, tender responses,
 * amendments, invoices, reminders, client progress reports, supplier price requests and purchase orders.
 *
 * - « À » (main recipient): exactly 1 address — the one who can sign (quote / tender response: the sender of the
 *   bill of quantities).
 * - « Cc »: as many as needed (technical cap SEND_CC_MAX); they get the PDF, never a signing link. No Bcc.
 * - Addresses are trimmed, lower-cased, checked; a duplicate (also between À and Cc) is refused.
 * Pure: shared by the dialog and the API routes.
 */
import { z } from 'zod';

export const SEND_CC_MAX = 50;

export type SendRecipients = { to: string; cc: string[] };

export type SendDocType =
  | 'quote'
  | 'invoice'
  | 'reminder'
  | 'amendment'
  | 'purchase_order'
  | 'tender_response'
  | 'client_report'
  | 'price_request'
  | 'retention_release'
  | 'site_sheet'
  | 'decompte';

export const SEND_DOC_TYPES: readonly SendDocType[] = [
  'quote',
  'invoice',
  'reminder',
  'amendment',
  'purchase_order',
  'tender_response',
  'client_report',
  'price_request',
  'retention_release',
  'site_sheet',
  'decompte',
];

const emailSchema = z.string().email().max(254);

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isEmailAddress(value: string): boolean {
  return emailSchema.safeParse(normalizeEmail(value)).success;
}

export type RecipientsCheck =
  | { ok: true; value: SendRecipients }
  | { ok: false; field: 'to' | 'cc'; messageKey: string; email?: string };

/** Normalises and checks one À + Cc list. Message keys live under `sendDialog.errors.*`. */
export function checkRecipients(input: { to?: string | null; cc?: ReadonlyArray<string> | null }): RecipientsCheck {
  const to = normalizeEmail(input.to ?? '');
  if (!to) return { ok: false, field: 'to', messageKey: 'sendDialog.errors.toRequired' };
  if (!isEmailAddress(to)) return { ok: false, field: 'to', messageKey: 'sendDialog.errors.invalid', email: to };
  const cc: string[] = [];
  for (const raw of input.cc ?? []) {
    const email = normalizeEmail(raw);
    if (!email) continue;
    if (!isEmailAddress(email)) return { ok: false, field: 'cc', messageKey: 'sendDialog.errors.invalid', email };
    if (email === to || cc.includes(email)) return { ok: false, field: 'cc', messageKey: 'sendDialog.errors.duplicate', email };
    cc.push(email);
  }
  if (cc.length > SEND_CC_MAX) return { ok: false, field: 'cc', messageKey: 'sendDialog.errors.tooMany' };
  return { ok: true, value: { to, cc } };
}

/** Text typed or pasted into the Cc field ("a@x.lu, b@y.lu; c@z.lu") → tokens. */
export function splitEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((token) => normalizeEmail(token))
    .filter(Boolean);
}

/** Request body part of every send route that uses the shared window. */
export const sendRecipientsSchema = z.object({
  to: z.string().trim().min(1, 'sendDialog.errors.toRequired').max(254),
  cc: z.array(z.string().trim().max(254)).max(SEND_CC_MAX, 'sendDialog.errors.tooMany').default([]),
});

export type SendRecipientsBody = z.infer<typeof sendRecipientsSchema>;

/** A suggestion shown in the window (pre-fill, contact search). */
export type RecipientSuggestion = { email: string; name?: string | null; source: RecipientSource };

export type RecipientSource = 'client' | 'billTo' | 'tenderSender' | 'tenderCc' | 'tenderContact' | 'project' | 'supplier' | 'supervisor' | 'lastSend' | 'contact';

/**
 * Pre-fill: the main recipient is the first candidate of the highest-priority source; the others become Cc
 * (duplicates dropped). Priority comes from the order of `candidates`.
 */
export function prefillFrom(candidates: ReadonlyArray<RecipientSuggestion>, options: { to?: string | null; ccSources?: ReadonlyArray<RecipientSource> } = {}): SendRecipients & { suggestions: RecipientSuggestion[] } {
  const seen = new Set<string>();
  const suggestions: RecipientSuggestion[] = [];
  for (const candidate of candidates) {
    const email = normalizeEmail(candidate.email ?? '');
    if (!email || !isEmailAddress(email) || seen.has(email)) continue;
    seen.add(email);
    suggestions.push({ ...candidate, email });
  }
  const forcedTo = options.to ? normalizeEmail(options.to) : '';
  const to = forcedTo && isEmailAddress(forcedTo) ? forcedTo : suggestions[0]?.email ?? '';
  const ccSources = new Set(options.ccSources ?? []);
  const cc = suggestions.filter((entry) => entry.email !== to && ccSources.has(entry.source)).map((entry) => entry.email);
  return { to, cc, suggestions };
}

/** What is still typed (not yet a chip) in the À and Cc inputs, next to the confirmed recipients. */
export type TypedRecipients = { value: SendRecipients; toText: string; ccText: string };
export type TypedRecipientsResult = TypedRecipients & { error: { field: 'to' | 'cc'; messageKey: string; email: string } | null };

function mergeTypedCc(value: SendRecipients, emails: ReadonlyArray<string>): TypedRecipientsResult {
  const cc = [...value.cc];
  const invalid: string[] = [];
  const duplicates: string[] = [];
  for (const raw of emails) {
    const email = normalizeEmail(raw);
    if (!email) continue;
    if (!isEmailAddress(email)) invalid.push(email);
    else if (email === value.to || cc.includes(email)) duplicates.push(email);
    else cc.push(email);
  }
  const problem = invalid.length ? { messageKey: 'sendDialog.errors.invalid', email: invalid.join(', ') } : duplicates.length ? { messageKey: 'sendDialog.errors.duplicate', email: duplicates.join(', ') } : null;
  return { value: cc.length === value.cc.length ? value : { ...value, cc }, toText: '', ccText: invalid.join(', '), error: problem ? { field: 'cc', ...problem } : null };
}

/**
 * Client report 27 Dec 2026 (one click must send): turns the typed text into recipients at once. The send button calls
 * it in the click itself, so an address typed but not confirmed with Enter is part of the first click.
 * Several addresses in « À »: the first is the main recipient, the others are copies.
 */
export function mergeTypedRecipients(input: TypedRecipients): TypedRecipientsResult {
  let value = input.value;
  const typedCc = splitEmails(input.ccText);
  const typedTo = splitEmails(input.toText);
  if (typedTo.length) {
    const [first, ...rest] = typedTo;
    if (!isEmailAddress(first)) return { value, toText: typedTo.join(', '), ccText: input.ccText, error: { field: 'to', messageKey: 'sendDialog.errors.invalid', email: first } };
    value = { to: first, cc: value.cc.filter((entry) => entry !== first) };
    typedCc.unshift(...rest.filter((entry) => entry !== first && !value.cc.includes(entry)));
  }
  return mergeTypedCc(value, typedCc);
}
