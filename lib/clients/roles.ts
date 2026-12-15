/**
 * Test report v3 I22: what a contact is on a building job. A contact may hold several roles; none = an ordinary
 * client. Labels: i18n "clientRoles.<role>" (lib/i18n/v3-messages.ts).
 */
export const CLIENT_ROLES = ['owner', 'bill_to', 'architect', 'general_contractor'] as const;
export type ClientRole = (typeof CLIENT_ROLES)[number];

export function isClientRole(value: unknown): value is ClientRole {
  return typeof value === 'string' && (CLIENT_ROLES as readonly string[]).includes(value);
}

/** The roles of a stored contact, known values only, in the canonical order. */
export function clientRolesOf(value: unknown): ClientRole[] {
  const roles = new Set(Array.isArray(value) ? value.filter(isClientRole) : []);
  return CLIENT_ROLES.filter((role) => roles.has(role));
}
