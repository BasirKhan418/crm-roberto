/**
 * Universal Planning spec (18 Dec 2026): who configures the planner (teams, resources, departments, working time,
 * internal categories). Planning managers (planning:manage) or settings administrators (settings:manage). Server-only.
 */
import { authorizeCompanyRoute } from "@/lib/company-route-access";

export async function authorizePlanningConfig() {
  const planning = await authorizeCompanyRoute({ moduleKey: "planning", action: "manage", feature: "businessCenter" });
  if (planning.success) return planning;
  const settings = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
  return settings.success ? settings : planning;
}
