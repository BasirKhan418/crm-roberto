import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';

import {
  ACCOUNTANT_PORTAL_PROTECTED_PREFIXES,
  ACCOUNTANT_PORTAL_PUBLIC_ROUTES,
  ADMIN_PROTECTED_PREFIXES,
  ADMIN_PUBLIC_ROUTES,
  PROTECTED_ROUTE_PREFIXES,
  PUBLIC_ROUTES,
  isPublicLinkPagePath,
  matchesRoutePrefix,
} from '@/lib/proxy-routes';
import { canAccessCrmPath, getDefaultCrmLandingPath, isPublicTokenPagePath, isPwaPublicPath } from '@/lib/route-access';

type ProxyAuthUser = {
  role?: string;
  isOnboardingComplete?: boolean;
  featureFlags?: Record<string, boolean>;
  modulePermissions?: Record<string, unknown>;
  hiddenModules?: string[] | null;
};

interface TokenPayload {
  sub: string;
  name: string;
  email: string;
  isOnboardingComplete?: boolean;
  isEmailVerified?: boolean;
  kind?: string;
  role?: string;
  companyId?: string | null;
}

// M10/B1: the page category lists live in lib/proxy-routes.ts (unchanged, + /construction and /exports) so a unit test
// can check that every page is covered by exactly one category.
const protectedRoutePrefixes: readonly string[] = PROTECTED_ROUTE_PREFIXES;
const adminProtectedPrefixes: readonly string[] = ADMIN_PROTECTED_PREFIXES;
const adminPublicRoutes: readonly string[] = ADMIN_PUBLIC_ROUTES;
const accountantPortalProtectedPrefixes: readonly string[] = ACCOUNTANT_PORTAL_PROTECTED_PREFIXES;
const accountantPortalPublicRoutes: readonly string[] = ACCOUNTANT_PORTAL_PUBLIC_ROUTES;
const publicRoutes: readonly string[] = PUBLIC_ROUTES;

async function verifyToken(token: string): Promise<TokenPayload | null> {
  try {
    const secret = new TextEncoder().encode(process.env.JWT_SECRET ?? '');
    const { payload } = await jwtVerify(token, secret);
    return payload as unknown as TokenPayload;
  } catch {
    return null;
  }
}

async function fetchProxyAuthUser(request: NextRequest): Promise<ProxyAuthUser | null> {
  const cookie = request.headers.get('cookie');
  if (!cookie) {
    return null;
  }

  try {
    const response = await fetch(new URL('/api/me?fch=1', request.url), {
      headers: { cookie },
      cache: 'no-store',
    });

    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as { success?: boolean; user?: ProxyAuthUser };
    return payload.success && payload.user ? payload.user : null;
  } catch {
    return null;
  }
}

function isExternalAccountant(payload: TokenPayload | null): boolean {
  return payload?.role === 'external_accountant';
}

function isValidAccountantPortalSession(payload: TokenPayload | null): boolean {
  return Boolean(payload && payload.kind === 'accountant_portal' && payload.role === 'external_accountant');
}

function hasLiveModulePermissions(user: ProxyAuthUser | null): user is ProxyAuthUser & { modulePermissions: Record<string, unknown> } {
  return Boolean(user?.modulePermissions && typeof user.modulePermissions === 'object');
}

export default async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get('token')?.value;
  const accountantToken = request.cookies.get('accountant-token')?.value;

  // M05/B4: the PWA files (sw.js, manifest, icons) are never redirected (lib/route-access.ts PWA_PUBLIC_PATHS).
  // Public token pages (/sign, M07 /amendment and /completion): no session needed, never redirected.
  // M10/B1: public link pages (/share, /external, /pay, /payment) matched no list before either (same outcome).
  if (isPwaPublicPath(pathname) || isPublicTokenPagePath(pathname) || isPublicLinkPagePath(pathname)) {
    return NextResponse.next();
  }

  // ── Admin routes (separate auth) ──────────────────────────────────────
  if (adminProtectedPrefixes.some((route) => matchesRoutePrefix(pathname, route))) {
    // Let the admin login page through
    if (adminPublicRoutes.includes(pathname)) {
      const adminPayload = request.cookies.get('admin-token')?.value
        ? await verifyToken(request.cookies.get('admin-token')!.value)
        : null;
      if (adminPayload && adminPayload.kind === 'admin') {
        return NextResponse.redirect(new URL('/admin', request.url));
      }
      return NextResponse.next();
    }
    // All other /admin/* pages require admin-token
    const adminToken = request.cookies.get('admin-token')?.value;
    const adminPayload = adminToken ? await verifyToken(adminToken) : null;
    if (!adminPayload || adminPayload.kind !== 'admin') {
      return NextResponse.redirect(new URL('/admin/login', request.url));
    }
    return NextResponse.next();
  }

  if (accountantPortalProtectedPrefixes.some((route) => matchesRoutePrefix(pathname, route))) {
    const accountantPayload = accountantToken ? await verifyToken(accountantToken) : null;

    if (accountantPortalPublicRoutes.includes(pathname)) {
      if (isValidAccountantPortalSession(accountantPayload)) {
        return NextResponse.redirect(new URL('/accountant-portal', request.url));
      }
      return NextResponse.next();
    }

    if (!isValidAccountantPortalSession(accountantPayload)) {
      const response = NextResponse.redirect(new URL('/accountant-portal/login', request.url));
      response.cookies.delete('accountant-token');
      return response;
    }

    return NextResponse.next();
  }

  if (protectedRoutePrefixes.some((route) => matchesRoutePrefix(pathname, route))) {
    const payload = token ? await verifyToken(token) : null;
    if (!payload) {
      return NextResponse.redirect(new URL('/login', request.url));
    }
    if (isExternalAccountant(payload)) {
      const response = NextResponse.redirect(new URL('/accountant-portal/login', request.url));
      response.cookies.delete('token');
      return response;
    }
    const proxyAuthUser = await fetchProxyAuthUser(request);
    const resolvedRole = proxyAuthUser?.role ?? payload.role;
    const resolvedFeatureFlags = proxyAuthUser?.featureFlags;
    const resolvedModulePermissions = proxyAuthUser?.modulePermissions;
    const isOnboardingComplete = proxyAuthUser?.isOnboardingComplete ?? payload.isOnboardingComplete;

    if (payload.isEmailVerified && !isOnboardingComplete) {
      return NextResponse.redirect(new URL('/onboarding', request.url));
    }
    if (hasLiveModulePermissions(proxyAuthUser) && !canAccessCrmPath(pathname, resolvedRole, resolvedModulePermissions, resolvedFeatureFlags)) {
      return NextResponse.redirect(
        new URL(getDefaultCrmLandingPath(resolvedRole, resolvedModulePermissions, resolvedFeatureFlags, proxyAuthUser?.hiddenModules), request.url)
      );
    }
    return NextResponse.next();
  }

  // An invitation to another company is opened while signed in (or the invited email resets its password from it):
  // show it instead of the dashboard.
  const isInvitation =
    (pathname === '/signup' && request.nextUrl.searchParams.has('invitationToken')) ||
    (pathname === '/forgot-password' && (request.nextUrl.searchParams.get('next') ?? '').startsWith('/signup?invitationToken='));
  if (publicRoutes.includes(pathname) && !isInvitation) {
    const payload = token ? await verifyToken(token) : null;
    if (payload) {
      if (isExternalAccountant(payload)) {
        const response = NextResponse.redirect(new URL('/accountant-portal/login', request.url));
        response.cookies.delete('token');
        return response;
      }
      if (payload.isEmailVerified && !payload.isOnboardingComplete) {
        return NextResponse.redirect(new URL('/onboarding', request.url));
      }
      const proxyAuthUser = await fetchProxyAuthUser(request);
      return NextResponse.redirect(
        new URL(
          getDefaultCrmLandingPath(
            proxyAuthUser?.role ?? payload.role,
            proxyAuthUser?.modulePermissions,
            proxyAuthUser?.featureFlags,
            proxyAuthUser?.hiddenModules
          ),
          request.url
        )
      );
    }
    return NextResponse.next();
  }

  if (pathname === '/onboarding') {
    const payload = token ? await verifyToken(token) : null;
    if (!payload) {
      return NextResponse.redirect(new URL('/login', request.url));
    }
    if (isExternalAccountant(payload)) {
      const response = NextResponse.redirect(new URL('/accountant-portal/login', request.url));
      response.cookies.delete('token');
      return response;
    }
    const proxyAuthUser = await fetchProxyAuthUser(request);
    const isOnboardingComplete = proxyAuthUser?.isOnboardingComplete ?? payload.isOnboardingComplete;
    if (isOnboardingComplete) {
      return NextResponse.redirect(
        new URL(
          getDefaultCrmLandingPath(
            proxyAuthUser?.role ?? payload.role,
            proxyAuthUser?.modulePermissions,
            proxyAuthUser?.featureFlags,
            proxyAuthUser?.hiddenModules
          ),
          request.url
        )
      );
    }
    return NextResponse.next();
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|sw\\.js$|manifest\\.webmanifest$|icons/|sign(?:/|$)).*)'],
};