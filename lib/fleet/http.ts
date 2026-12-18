/**
 * Fleet & equipment: who reads it (planning:view, Business Center: every sector) and who changes it (planning:manage
 * or settings:manage, like the planner resources). Server-only.
 */
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { authorizePlanningConfig } from "@/lib/planning/route-auth";

export function authorizeFleetView() {
  return authorizeCompanyRoute({ moduleKey: "planning", action: "view", feature: "businessCenter" });
}

export const authorizeFleetManage = authorizePlanningConfig;
