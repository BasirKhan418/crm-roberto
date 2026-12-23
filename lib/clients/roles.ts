/**
 * What a contact is for the company. A contact may hold several roles and stays ONE record; none = an ordinary client.
 * A customer and a project owner (maître d'ouvrage) are two roles: they may be the same company, or not.
 * Labels: i18n "clientRoles.<role>".
 */
export const CLIENT_ROLES = [
  'prospect',
  'client',
  'bill_to',
  'owner',
  'project_manager',
  'architect',
  'engineering_office',
  'supplier',
  'subcontractor',
  'general_contractor',
  'insurer',
  'automotive_expert',
  'leasing_company',
  'fleet_manager',
  'partner',
] as const;
export type ClientRole = (typeof CLIENT_ROLES)[number];

/** Roles that only exist on building jobs. */
const SITE_ROLES: ReadonlyArray<ClientRole> = ['bill_to', 'owner', 'project_manager', 'architect', 'engineering_office', 'general_contractor'];

/** Roles that only exist in the garage trade (insurance claims, leasing, fleets). */
const GARAGE_ROLES: ReadonlyArray<ClientRole> = ['insurer', 'automotive_expert', 'leasing_company', 'fleet_manager'];

/** Roles whose contact is bought from: they get a linked supplier record (purchase orders, expenses). */
export const SUPPLIER_SIDE_ROLES = ['supplier', 'subcontractor'] as const satisfies ReadonlyArray<ClientRole>;
export type SupplierSideRole = (typeof SUPPLIER_SIDE_ROLES)[number];

export function isClientRole(value: unknown): value is ClientRole {
  return typeof value === 'string' && (CLIENT_ROLES as readonly string[]).includes(value);
}

/** The roles of a stored contact, known values only, in the canonical order. A client is no longer a prospect. */
export function clientRolesOf(value: unknown): ClientRole[] {
  const roles = new Set(Array.isArray(value) ? value.filter(isClientRole) : []);
  if (roles.has('client')) roles.delete('prospect');
  return CLIENT_ROLES.filter((role) => roles.has(role));
}

export function supplierSideRolesOf(value: unknown): SupplierSideRole[] {
  const roles = clientRolesOf(value);
  return SUPPLIER_SIDE_ROLES.filter((role) => roles.includes(role));
}

/** The contact is only bought from (no quote, invoice or job of its own is expected). */
export function isSupplierSideOnly(value: unknown): boolean {
  const roles = clientRolesOf(value);
  return roles.length > 0 && roles.every((role) => (SUPPLIER_SIDE_ROLES as readonly string[]).includes(role));
}

/** Adds or removes one role; "client" and "prospect" exclude each other. */
export function toggleClientRole(roles: ReadonlyArray<ClientRole>, role: ClientRole): ClientRole[] {
  if (roles.includes(role)) return clientRolesOf(roles.filter((item) => item !== role));
  const kept = role === 'prospect' ? roles.filter((item) => item !== 'client') : roles;
  return clientRolesOf([...kept, role]);
}

/**
 * The roles offered in the form: building trades see the building roles, garages the garage roles (insurer, expert,
 * leasing company, fleet manager), every trade the general ones.
 */
export function offeredClientRoles(params: { buildingTrade: boolean; garageTrade?: boolean; canUseSuppliers: boolean; current?: ReadonlyArray<ClientRole> }): ClientRole[] {
  return CLIENT_ROLES.filter((role) => {
    if (params.current?.includes(role)) return true;
    if (!params.buildingTrade && SITE_ROLES.includes(role)) return false;
    if (!params.garageTrade && GARAGE_ROLES.includes(role)) return false;
    return params.canUseSuppliers || !(SUPPLIER_SIDE_ROLES as readonly string[]).includes(role);
  });
}
