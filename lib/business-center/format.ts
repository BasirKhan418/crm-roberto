/**
 * M03/F2: date formatting for the Business Center pages (client-safe, no dayjs plugins).
 * Day values (project dates, deadlines, time entries) are stored at 00:00 UTC of their calendar day (D21),
 * so they are formatted in UTC; instants (appointments, comments) use Europe/Luxembourg.
 */
export type UiLocale = 'en' | 'fr';

export const BUSINESS_TIME_ZONE = 'Europe/Luxembourg';

function intlLocale(locale: UiLocale) {
  return locale === 'fr' ? 'fr-FR' : 'en-GB';
}

function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "7 Dec 2026" for a day value (UTC midnight). */
export function formatDay(locale: UiLocale, value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return '';
  return new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** "7 Dec 2026, 14:30" in Europe/Luxembourg. */
export function formatDateTime(locale: UiLocale, value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return '';
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeStyle: 'short', timeZone: BUSINESS_TIME_ZONE }).format(date);
}

/** Google Maps search URL of a site address (null when empty). */
export function mapsUrl(address: { street?: string | null; postalCode?: string | null; city?: string | null; country?: string | null } | null | undefined): string | null {
  if (!address) return null;
  const parts = [address.street, [address.postalCode, address.city].filter(Boolean).join(' '), address.country].map((part) => (part ?? '').trim()).filter(Boolean);
  if (parts.length === 0 || !(address.street || address.city)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(', '))}`;
}
