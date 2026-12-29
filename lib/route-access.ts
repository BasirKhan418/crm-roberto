import type { CompanyFeatureFlags } from "@/lib/company-features";
import { hasModuleActionAccess, canManageRoleMatrix } from "@/lib/module-access";
import type { ModulePermissionsMap } from "@/lib/permissions";

export { canManageRoleMatrix, hasModuleActionAccess } from "@/lib/module-access";

function matchesRoutePrefix(pathname: string, route: string): boolean {
  return pathname === route || pathname.startsWith(`${route}/`);
}

function isFeatureEnabled(
  featureFlags: Partial<CompanyFeatureFlags> | null | undefined,
  feature: keyof CompanyFeatureFlags
) {
  return featureFlags?.[feature] !== false;
}

/**
 * M05/B4: PWA files served to everyone (service worker, manifest, icons). The proxy lets them through untouched:
 * a redirect to /login would silently break installation and push.
 */
export const PWA_PUBLIC_PATHS = ["/sw.js", "/manifest.webmanifest", "/icons"] as const;

export function isPwaPublicPath(pathname: string): boolean {
  return PWA_PUBLIC_PATHS.some((route) => matchesRoutePrefix(pathname, route));
}

/**
 * Public token pages: no session, no CRM shell, never redirected by the proxy. /sign (quotes), and M07: /amendment
 * (customer accepts / refuses an amendment) and /completion (remote completion report signature).
 */
export const PUBLIC_TOKEN_PAGE_PREFIXES = ["/sign", "/amendment", "/completion"] as const;

export function isPublicTokenPagePath(pathname: string): boolean {
  return PUBLIC_TOKEN_PAGE_PREFIXES.some((route) => matchesRoutePrefix(pathname, route));
}

/** M03/B7: Business Center page prefix → the module whose `view` opens it (/profitability needs projectFinancials). */
const BUSINESS_CENTER_PATHS = [
  ["/projects", "projects"],
  // Garage sector (§9): insurance claims are part of the repair-order work.
  ["/claims", "projects"],
  ["/tasks", "tasks"],
  ["/calendar", "calendar"],
  ["/documents", "documents"],
  ["/profitability", "projectFinancials"],
] as const;

export function businessCenterModuleForPath(pathname: string) {
  return BUSINESS_CENTER_PATHS.find(([prefix]) => matchesRoutePrefix(pathname, prefix))?.[1] ?? null;
}

export function canAccessCrmPath(
  pathname: string,
  role: string | null | undefined,
  modulePermissions?: ModulePermissionsMap | null,
  featureFlags?: Partial<CompanyFeatureFlags> | null
): boolean {
  if (matchesRoutePrefix(pathname, "/exports")) {
    return isFeatureEnabled(featureFlags, "exports") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "financialDashboard", action: "export" });
  }

  if (matchesRoutePrefix(pathname, "/dashboard")) {
    return isFeatureEnabled(featureFlags, "financialDashboard") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "financialDashboard", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/expenses")) {
    return isFeatureEnabled(featureFlags, "expenses") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "expenses", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/tickets")) {
    return isFeatureEnabled(featureFlags, "tickets") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "tickets", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/settings/users")) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "users", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/settings/roles")) {
    return canManageRoleMatrix(role, featureFlags);
  }

  // M02/F1: company configuration pages (permission AND feature).
  if (matchesRoutePrefix(pathname, "/settings/custom-fields")) {
    return isFeatureEnabled(featureFlags, "customFields") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "customFields", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/settings/workflows")) {
    return isFeatureEnabled(featureFlags, "workflows") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "workflows", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/settings/numbering") || matchesRoutePrefix(pathname, "/settings/files")) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "settings", action: "manage" });
  }

  if (matchesRoutePrefix(pathname, "/settings/company-defaults")) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "settings", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/settings/expenses")) {
    return isFeatureEnabled(featureFlags, "expenses") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "expenses", action: "view" });
  }

  if (
    pathname === "/settings" ||
    matchesRoutePrefix(pathname, "/settings/reminders") ||
    matchesRoutePrefix(pathname, "/settings/stripe") ||
    // Garages: maintenance intervals (the page itself is shown to garages only).
    matchesRoutePrefix(pathname, "/settings/maintenance") ||
    matchesRoutePrefix(pathname, "/settings/workshop")
  ) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "settings", action: "view" });
  }

  // M04/F1: tenders need the construction feature explicitly ON (paid module, default off) AND tenders:view.
  if (matchesRoutePrefix(pathname, "/tenders")) {
    return featureFlags?.construction === true && hasModuleActionAccess({ role, modulePermissions, moduleKey: "tenders", action: "view" });
  }

  // Universal Planning spec 18 Dec 2026: Settings → Planning (working time, departments, teams, internal agenda), every
  // sector: settings administrators or planning managers (Business Center).
  if (matchesRoutePrefix(pathname, "/settings/planning")) {
    return (
      isFeatureEnabled(featureFlags, "businessCenter") &&
      (hasModuleActionAccess({ role, modulePermissions, moduleKey: "settings", action: "view" }) || hasModuleActionAccess({ role, modulePermissions, moduleKey: "planning", action: "manage" }))
    );
  }

  // M05/F4: construction settings: site reminders (planning:manage) and checklist templates (checklists:view).
  if (matchesRoutePrefix(pathname, "/settings/site-reminders")) {
    return featureFlags?.construction === true && hasModuleActionAccess({ role, modulePermissions, moduleKey: "planning", action: "manage" });
  }
  if (matchesRoutePrefix(pathname, "/settings/checklists")) {
    return featureFlags?.construction === true && hasModuleActionAccess({ role, modulePermissions, moduleKey: "checklists", action: "view" });
  }

  // M05/F1 + Universal Planning spec 18 Dec 2026 (§6): every sector plans its people and resources, so planning needs
  // the Business Center (not the construction licence) AND planning:view.
  if (matchesRoutePrefix(pathname, "/planning")) {
    return isFeatureEnabled(featureFlags, "businessCenter") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "planning", action: "view" });
  }

  // M05/F3: /field (my day) is every company member's own space (self API), for construction companies.
  if (matchesRoutePrefix(pathname, "/field")) {
    return featureFlags?.construction === true;
  }

  // Fleet & equipment (client request 18 Dec 2026): every sector's vehicles, machinery, equipment and tools, read with
  // the planning (Business Center AND planning:view); changes need planning:manage or settings:manage (APIs).
  if (matchesRoutePrefix(pathname, "/fleet")) {
    return isFeatureEnabled(featureFlags, "businessCenter") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "planning", action: "view" });
  }

  // Human resources (29 Dec 2026), every sector: Business Center AND hr:view; /my-hr is the person's own file (self API).
  if (matchesRoutePrefix(pathname, "/hr/time")) {
    return isFeatureEnabled(featureFlags, "businessCenter") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "hrTime", action: "view" });
  }
  if (matchesRoutePrefix(pathname, "/hr")) {
    return isFeatureEnabled(featureFlags, "businessCenter") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "hr", action: "view" });
  }
  if (matchesRoutePrefix(pathname, "/my-hr")) {
    return isFeatureEnabled(featureFlags, "businessCenter");
  }

  // M05/F2: team absences (my requests + team requests): Business Center AND absences:view (Universal Planning §3, every sector).
  if (matchesRoutePrefix(pathname, "/team")) {
    return isFeatureEnabled(featureFlags, "businessCenter") && hasModuleActionAccess({ role, modulePermissions, moduleKey: "absences", action: "view" });
  }

  // M06/F1–F2: materials catalogue and purchase orders need the construction feature explicitly ON AND the module's
  // view permission (M04-D29 pattern).
  if (matchesRoutePrefix(pathname, "/materials")) {
    return featureFlags?.construction === true && hasModuleActionAccess({ role, modulePermissions, moduleKey: "materials", action: "view" });
  }
  if (matchesRoutePrefix(pathname, "/purchase-orders")) {
    return featureFlags?.construction === true && hasModuleActionAccess({ role, modulePermissions, moduleKey: "purchaseOrders", action: "view" });
  }

  // M08/B4: the global construction dashboard needs the construction feature explicitly ON (paid module, default off,
  // M04-D29 pattern) AND constructionDashboard:view (M08-D1).
  if (matchesRoutePrefix(pathname, "/construction")) {
    return featureFlags?.construction === true && hasModuleActionAccess({ role, modulePermissions, moduleKey: "constructionDashboard", action: "view" });
  }

  // M03/B7: Business Center pages (feature businessCenter AND view on their module).
  const businessCenterModule = businessCenterModuleForPath(pathname);
  if (businessCenterModule) {
    return isFeatureEnabled(featureFlags, "businessCenter") && hasModuleActionAccess({ role, modulePermissions, moduleKey: businessCenterModule, action: "view" });
  }

  // Garage sector: customer vehicles are client records (clients:view). /contacts: the same records, by role.
  if (["/clients", "/contacts", "/vehicles"].some((prefix) => matchesRoutePrefix(pathname, prefix))) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "clients", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/suppliers")) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "suppliers", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/catalogue")) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "catalogue", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/quotes")) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "quotes", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/notes")) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "notes", action: "view" });
  }

  if (matchesRoutePrefix(pathname, "/invoices")) {
    return hasModuleActionAccess({ role, modulePermissions, moduleKey: "invoices", action: "view" });
  }

  return true;
}

export function getSettingsLandingPath(
  role: string | null | undefined,
  modulePermissions?: ModulePermissionsMap | null,
  featureFlags?: Partial<CompanyFeatureFlags> | null
) {
  const candidates = ["/settings", "/settings/users", "/settings/expenses", "/settings/roles", "/settings/custom-fields", "/settings/workflows"] as const;

  return (
    candidates.find((pathname) => canAccessCrmPath(pathname, role, modulePermissions, featureFlags)) || null
  );
}

export function getDefaultCrmLandingPath(
  role: string | null | undefined,
  modulePermissions?: ModulePermissionsMap | null,
  featureFlags?: Partial<CompanyFeatureFlags> | null,
  hiddenModules?: ReadonlyArray<string> | null
): string {
  const settingsLandingPath = getSettingsLandingPath(role, modulePermissions, featureFlags);
  // M05/F3: technicians of a construction company land on their day (/field); everyone else is unchanged.
  const fieldFirst = role === "technician" && featureFlags?.construction === true && !isNavPathHidden("/field", hiddenModules) ? ["/field"] : [];
  const candidates = [
    ...fieldFirst,
    "/dashboard",
    "/expenses",
    "/tickets",
    "/clients",
    "/suppliers",
    "/catalogue",
    "/quotes",
    "/invoices",
    "/notes",
    settingsLandingPath,
    "/profile",
  ];

  const nextPath = candidates.find(
    (pathname): pathname is string => typeof pathname === "string" && canAccessCrmPath(pathname, role, modulePermissions, featureFlags)
  );

  return nextPath || "/logout";
}
/**
 * M09/F1: CRM nav path → the catalogue module (lib/modules/catalogue.ts) whose "hidden" flag removes the menu entry.
 * Hidden ≠ disabled (M09 §4.5): this is used for MENUS ONLY; pages and APIs stay reachable. Most specific prefix first.
 * Core modules (clients, quotes, invoices, settings…) are listed too but can never be hidden (B5 refuses it).
 */
const NAV_PATH_MODULES: ReadonlyArray<readonly [string, string]> = [
  ["/settings/custom-fields", "customFields"],
  ["/settings/workflows", "workflows"],
  ["/settings/roles", "advancedRoles"],
  ["/settings/expenses", "expenses"],
  ["/settings/planning", "businessCenter"],
  ["/settings/site-reminders", "construction"],
  ["/settings/checklists", "construction"],
  ["/settings/users", "users"],
  ["/settings", "settings"],
  ["/dashboard", "financialDashboard"],
  ["/exports", "exports"],
  ["/expenses", "expenses"],
  ["/tickets", "tickets"],
  ["/construction", "construction"],
  ["/field", "construction"],
  ["/tenders", "construction"],
  ["/planning", "businessCenter"],
  ["/team", "businessCenter"],
  ["/fleet", "businessCenter"],
  ["/hr", "businessCenter"],
  ["/my-hr", "businessCenter"],
  ["/materials", "construction"],
  ["/purchase-orders", "construction"],
  ["/projects", "businessCenter"],
  ["/claims", "businessCenter"],
  ["/tasks", "businessCenter"],
  ["/calendar", "businessCenter"],
  ["/documents", "businessCenter"],
  ["/profitability", "businessCenter"],
  ["/clients", "clients"],
  ["/contacts", "clients"],
  ["/vehicles", "clients"],
  ["/suppliers", "suppliers"],
  ["/catalogue", "catalogue"],
  ["/quotes", "quotes"],
  ["/invoices", "invoices"],
  ["/notes", "notes"],
];

export function moduleKeyForNavPath(pathname: string): string | null {
  return NAV_PATH_MODULES.find(([prefix]) => matchesRoutePrefix(pathname, prefix))?.[1] ?? null;
}

/** True when the nav entry for `pathname` belongs to a module the company hid (menus only). */
export function isNavPathHidden(pathname: string, hiddenModules: ReadonlyArray<string> | null | undefined): boolean {
  if (!hiddenModules || hiddenModules.length === 0) return false;
  const moduleKey = moduleKeyForNavPath(pathname);
  return moduleKey !== null && hiddenModules.includes(moduleKey);
}
