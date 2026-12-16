/**
 * Client list export (app/api/clients/export): address and role columns. Pure, client-safe.
 */
import { clientRolesOf } from "@/lib/clients/roles";
import { contactsMessages } from "@/lib/i18n/contacts-messages";
import type { CustomFieldLocale } from "@/lib/custom-fields/values";

export type ExportedClient = {
  address?: string | null;
  addressDetails?: { streetNumber?: string | null; streetName?: string | null; postalCode?: string | null; city?: string | null; country?: string | null } | null;
  roles?: unknown;
};

/** Client report 16 Dec 2026: the address in columns. The structured address, else the free-text one as the street. */
export function clientAddressColumns(record: ExportedClient): { street: string; postalCode: string; city: string; country: string } {
  const details = record.addressDetails ?? null;
  const street = [details?.streetNumber, details?.streetName].map((part) => (part ?? "").trim()).filter(Boolean).join(" ");
  const postalCode = (details?.postalCode ?? "").trim();
  const city = (details?.city ?? "").trim();
  const country = (details?.country ?? "").trim();
  const structured = Boolean(street || postalCode || city || country);
  return { street: structured ? street : (record.address ?? "").trim(), postalCode, city, country };
}

/** Client report 16 Dec 2026: the contact's roles (maître d'ouvrage, architecte…). No role = an ordinary client. */
export function clientRolesLabel(record: ExportedClient, locale: CustomFieldLocale): string {
  const labels = contactsMessages[locale].clientRoles as Record<string, string>;
  const roles = clientRolesOf(record.roles);
  return (roles.length > 0 ? roles : ["client"]).map((role) => labels[role] ?? role).join(", ");
}
