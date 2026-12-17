/**
 * Client report 17 Dec 2026 (I8): mandatory mentions of an invoice. Without the client's address an invoice is
 * incomplete: creating, issuing and sending it shows a warning (issuing needs an explicit confirmation).
 * Client-safe (used by the invoice form, the send dialog, the project billing wizard and the issue route).
 */
type LooseAddressDetails = {
  streetNumber?: string | null;
  streetName?: string | null;
  /** Client records (`/api/clients`) carry `street`; invoice snapshots carry streetNumber / streetName. */
  street?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
};

const filled = (value: string | null | undefined) => typeof value === "string" && value.trim().length > 0;

export function clientAddressMissing(snapshot: { address?: string | null; addressDetails?: LooseAddressDetails | null } | null | undefined): boolean {
  if (!snapshot) return true;
  const d = snapshot.addressDetails ?? null;
  // A country alone is not an address: a street, a postcode or a town is needed.
  if (d && (filled(d.streetNumber) || filled(d.streetName) || filled(d.street) || filled(d.postalCode) || filled(d.city))) return false;
  return !filled(snapshot.address);
}
