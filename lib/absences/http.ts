/**
 * M05/B2: helpers of the absence routes (server-only).
 */
import type { AbsenceActor } from "@/db/repository/absence";
import { canSeeTeamAbsences } from "@/lib/absences/rules";
import type { CompanyRouteAccess } from "@/lib/company-route-access";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

export function absenceActorOf(auth: Granted): AbsenceActor {
  return { userId: auth.user.id, canManage: auth.permissions.canManage, canSeeTeam: canSeeTeamAbsences(auth.permissions) };
}
