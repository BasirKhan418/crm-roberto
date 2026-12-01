/**
 * M03/B6: shared helpers of the time-entry routes.
 */
import type { TimeEntryAccess } from "@/db/repository/time-entry";
import type { CompanyRouteAccess } from "@/lib/company-route-access";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** `auth` comes from a projects:* authorization: canManage = projects:manage (entries of everyone). */
export function timeEntryAccessOf(auth: Granted): TimeEntryAccess {
  return { userId: auth.user.id, role: String(auth.user.role ?? ""), canManage: auth.permissions.canManage };
}
