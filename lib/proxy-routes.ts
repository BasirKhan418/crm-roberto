/**
 * M10/B1: the page categories of proxy.ts, exported so tests/unit/security/proxy-routes.test.ts can check that every
 * app/**\/page.tsx is covered by exactly one category. proxy.ts imports these lists (moved here unchanged, plus the
 * B1 additions marked below); the rules themselves stay in proxy.ts and lib/route-access.ts.
 *
 * Categories (in the order proxy.ts checks them):
 * - public token pages: lib/route-access.ts PUBLIC_TOKEN_PAGE_PREFIXES (/sign, /amendment, /completion) and
 *   PUBLIC_LINK_PAGE_PREFIXES below: no session, never redirected.
 * - admin: ADMIN_PROTECTED_PREFIXES (admin-token; ADMIN_PUBLIC_ROUTES are the login / forgot-password pages).
 * - accountant portal: ACCOUNTANT_PORTAL_PROTECTED_PREFIXES (accountant-token; its own public login pages).
 * - CRM: PROTECTED_ROUTE_PREFIXES (CRM token, onboarding, canAccessCrmPath).
 * - public: PUBLIC_ROUTES (exact paths; a signed-in user is sent to the CRM landing page).
 * - session utility: SESSION_UTILITY_ROUTES (exact paths; /onboarding is gated by the proxy, /logout clears the
 *   session itself and is always reachable).
 */

export const PROTECTED_ROUTE_PREFIXES = [
  '/dashboard',
  '/clients',
  // « Contacts & Entreprises »: every contact and the categories that have no page of their own.
  '/contacts',
  // Garage sector: customer vehicles and insurance claims.
  '/vehicles',
  '/claims',
  '/suppliers',
  '/notes',
  '/follow-up-tracking',
  '/profile',
  // Test report v3 I17: « Mon compte » (password, notifications, tour).
  '/account',
  '/products',
  '/quotes',
  '/invoices',
  '/expenses',
  '/tickets',
  '/catalogue',
  '/settings',
  // M03: Business Center pages (/share/[token] stays public).
  '/projects',
  '/tasks',
  '/calendar',
  '/documents',
  '/profitability',
  // M04: tenders (list + review).
  '/tenders',
  // M05: planning, team absences, field home.
  '/planning',
  '/team',
  '/field',
  // Fleet & equipment (client request 18 Dec 2026).
  '/fleet',
  // Human resources (29 Dec 2026): employee files and one's own file.
  '/hr',
  '/my-hr',
  // M06: materials catalogue and purchase orders.
  '/materials',
  '/purchase-orders',
  // M10/B1: pages that were only checked client-side. Unauthenticated visitors are now sent to /login by the proxy
  // like every other CRM page: the M08 construction dashboard and the M02 accounting exports page.
  '/construction',
  '/exports',
] as const;

export const ADMIN_PROTECTED_PREFIXES = ['/admin'] as const;
export const ADMIN_PUBLIC_ROUTES = ['/admin/login', '/admin/forgot-password'] as const;
export const ACCOUNTANT_PORTAL_PROTECTED_PREFIXES = ['/accountant-portal'] as const;
export const ACCOUNTANT_PORTAL_PUBLIC_ROUTES = ['/accountant-portal/login', '/accountant-portal/forgot-password'] as const;
export const PUBLIC_ROUTES = ['/', '/login', '/signup', '/workspace-setup', '/forgot-password'] as const;

/**
 * M10/B1: public link pages that need no session (they already fell through the proxy untouched; listing them makes
 * the category explicit, no behaviour change): M03 project share links (/share/[token]), M06 external participant
 * portal (/external/[token]), the invoice payment link (/pay/[token]), the Stripe return page (/payment/success) and
 * the garage customer / insurer portal (/portal/[token]).
 */
export const PUBLIC_LINK_PAGE_PREFIXES = ['/share', '/external', '/pay', '/payment', '/portal'] as const;

/** Exact session pages outside the CRM shell: /onboarding (gated in proxy.ts) and /logout (always reachable). */
export const SESSION_UTILITY_ROUTES = ['/onboarding', '/logout'] as const;

export function matchesRoutePrefix(pathname: string, route: string): boolean {
  return pathname === route || pathname.startsWith(`${route}/`);
}

export function isPublicLinkPagePath(pathname: string): boolean {
  return PUBLIC_LINK_PAGE_PREFIXES.some((route) => matchesRoutePrefix(pathname, route));
}
