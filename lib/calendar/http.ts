/**
 * M03/B3: shared helpers of the calendar routes.
 */
import type { CalendarAccess } from "@/db/repository/calendar";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** `auth` must come from a calendar:* authorization (permissions = calendar module). */
export async function calendarAccessOf(auth: Granted): Promise<CalendarAccess> {
  const projects = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: "projects", featureFlags: auth.company.featureFlags });
  return { userId: auth.user.id, role: String(auth.user.role ?? ""), canManage: auth.permissions.canManage, canManageProjects: projects.canManage };
}

export const userLocale = (auth: Granted): "en" | "fr" => (auth.user.locale === "en" ? "en" : "fr");
