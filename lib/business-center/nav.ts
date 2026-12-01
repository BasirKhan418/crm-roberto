/**
 * M03/B7: Business Center navigation items (client-safe). GET /api/sidebar returns the ones the caller may open;
 * page access itself is enforced by canAccessCrmPath (lib/route-access.ts) in the proxy, the layouts and the sidebar.
 */
export const BUSINESS_CENTER_NAV = [
  { key: "projects", url: "/projects", moduleKey: "projects" },
  { key: "tasks", url: "/tasks", moduleKey: "tasks" },
  { key: "calendar", url: "/calendar", moduleKey: "calendar" },
  { key: "documents", url: "/documents", moduleKey: "documents" },
] as const;

export type BusinessCenterNavKey = (typeof BUSINESS_CENTER_NAV)[number]["key"];

export type BusinessCenterNavItem = {
  key: BusinessCenterNavKey;
  url: string;
  /** Tasks only: open tasks assigned to the caller and how many of them are overdue. */
  badge?: { open: number; overdue: number };
};
