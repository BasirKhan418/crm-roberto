/**
 * M10/B1: page audit. Every app/**\/page.tsx must be covered by EXACTLY ONE proxy category
 * (lib/proxy-routes.ts + lib/route-access.ts, used by proxy.ts): public token / public link pages, admin, accountant
 * portal, CRM (protected), public (exact), session utility (exact). A new CRM page that is not in
 * PROTECTED_ROUTE_PREFIXES fails here instead of silently skipping the proxy's login / permission redirect.
 */
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import {
  ACCOUNTANT_PORTAL_PROTECTED_PREFIXES,
  ACCOUNTANT_PORTAL_PUBLIC_ROUTES,
  ADMIN_PROTECTED_PREFIXES,
  ADMIN_PUBLIC_ROUTES,
  PROTECTED_ROUTE_PREFIXES,
  PUBLIC_LINK_PAGE_PREFIXES,
  PUBLIC_ROUTES,
  SESSION_UTILITY_ROUTES,
  matchesRoutePrefix,
} from "@/lib/proxy-routes";
import { PUBLIC_TOKEN_PAGE_PREFIXES } from "@/lib/route-access";

const APP_DIR = path.join(process.cwd(), "app");

function pageFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "api") continue;
      pageFiles(full, out);
    } else if (name === "page.tsx") {
      out.push(full);
    }
  }
  return out;
}

/** app/(auth)/login/page.tsx → /login; app/page.tsx → /; dynamic segments stay literal ([id]). */
function pagePath(file: string): string {
  const segments = path
    .relative(APP_DIR, path.dirname(file))
    .split(path.sep)
    .filter((segment) => segment && !/^\(.*\)$/.test(segment));
  return `/${segments.join("/")}`;
}

const anyPrefix = (prefixes: readonly string[]) => (pathname: string) => prefixes.some((prefix) => matchesRoutePrefix(pathname, prefix));
const exact = (routes: readonly string[]) => (pathname: string) => routes.includes(pathname);

const CATEGORIES: Record<string, (pathname: string) => boolean> = {
  publicToken: anyPrefix([...PUBLIC_TOKEN_PAGE_PREFIXES, ...PUBLIC_LINK_PAGE_PREFIXES]),
  admin: anyPrefix(ADMIN_PROTECTED_PREFIXES),
  accountantPortal: anyPrefix(ACCOUNTANT_PORTAL_PROTECTED_PREFIXES),
  crm: anyPrefix(PROTECTED_ROUTE_PREFIXES),
  public: exact(PUBLIC_ROUTES),
  sessionUtility: exact(SESSION_UTILITY_ROUTES),
};

function categoriesOf(pathname: string): string[] {
  return Object.entries(CATEGORIES)
    .filter(([, matches]) => matches(pathname))
    .map(([name]) => name);
}

const PAGES = pageFiles(APP_DIR).map(pagePath).sort();

describe("proxy page categories (M10/B1)", () => {
  it("discovers the app pages", () => {
    expect(PAGES.length).toBeGreaterThan(70);
    expect(PAGES).toContain("/login");
    expect(PAGES).toContain("/projects/[id]");
  });

  it.each(PAGES)("%s is covered by exactly one category", (pathname) => {
    expect(categoriesOf(pathname), pathname).toHaveLength(1);
  });

  it.each([
    ["/construction", "crm"],
    ["/exports", "crm"],
    ["/projects/[id]/amendments/[amendmentId]", "crm"],
    ["/tenders/[id]/review", "crm"],
    ["/team/absences", "crm"],
    ["/field", "crm"],
    ["/materials", "crm"],
    ["/purchase-orders/[id]", "crm"],
    ["/settings/modules", "crm"],
    ["/sign/[token]", "publicToken"],
    ["/amendment/[token]", "publicToken"],
    ["/completion/[token]", "publicToken"],
    ["/share/[token]", "publicToken"],
    ["/external/[token]", "publicToken"],
    ["/pay/[token]", "publicToken"],
    ["/payment/success", "publicToken"],
    ["/portal/[token]", "publicToken"],
    ["/admin/companies/[id]", "admin"],
    ["/admin/login", "admin"],
    ["/accountant-portal/tickets/[id]", "accountantPortal"],
    ["/login", "public"],
    ["/workspace-setup", "public"],
    ["/onboarding", "sessionUtility"],
    ["/logout", "sessionUtility"],
  ])("%s → %s", (pathname, category) => {
    expect(categoriesOf(pathname)).toEqual([category]);
  });

  it("admin and accountant public pages stay inside their own prefix", () => {
    for (const route of ADMIN_PUBLIC_ROUTES) expect(categoriesOf(route)).toEqual(["admin"]);
    for (const route of ACCOUNTANT_PORTAL_PUBLIC_ROUTES) expect(categoriesOf(route)).toEqual(["accountantPortal"]);
  });

  it("does not capture look-alike paths", () => {
    expect(categoriesOf("/constructions")).toEqual([]);
    expect(categoriesOf("/exportsx")).toEqual([]);
    expect(categoriesOf("/payments")).toEqual([]);
    expect(categoriesOf("/sharex")).toEqual([]);
  });

  it("proxy.ts uses the exported lists and bypasses the public link pages", () => {
    const source = readFileSync(path.join(process.cwd(), "proxy.ts"), "utf8");
    for (const name of [
      "PROTECTED_ROUTE_PREFIXES",
      "ADMIN_PROTECTED_PREFIXES",
      "ADMIN_PUBLIC_ROUTES",
      "ACCOUNTANT_PORTAL_PROTECTED_PREFIXES",
      "ACCOUNTANT_PORTAL_PUBLIC_ROUTES",
      "PUBLIC_ROUTES",
      "isPublicLinkPagePath",
      "isPublicTokenPagePath",
    ]) {
      expect(source, name).toContain(name);
    }
    expect(source).toContain("pathname === '/onboarding'");
  });
});
