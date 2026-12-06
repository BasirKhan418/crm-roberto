import { NextResponse } from "next/server";

import { getOperationsSummary } from "@/db/repository/dashboard-operations";
import { buildCalendarFeed, resolveCalendarAccess } from "@/lib/calendar/feed";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import type { PermissionModuleKey } from "@/lib/permissions";
import { internalError } from "@/lib/projects/http";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import { dayBounds } from "@/lib/tasks/dates";

/**
 * GET /api/dashboard/operations (company-self) → `{success, summary}`: active and late projects, open tasks, today's
 * appointments and the records per step of the company's workflows. Each part needs `view` on its module (null or
 * left out otherwise); projects, tasks and appointments also need the Business Center. No money.
 */
export async function GET() {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const { featureFlags } = auth.company;
    const role = String(auth.user.role ?? "");
    const permissions = (moduleKey: PermissionModuleKey) => getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey, featureFlags });
    const [projects, tasks, calendar, quotes] = await Promise.all([permissions("projects"), permissions("tasks"), permissions("calendar"), permissions("quotes")]);
    const business = featureFlags.businessCenter && !auth.entitlements.hiddenModuleKeys.includes("businessCenter");

    const todaysAppointments = async () => {
      if (!business || !calendar.canView) return null;
      const { start, end } = dayBounds(new Date());
      const feed = await buildCalendarFeed({
        companyId: auth.companyObjectId,
        scope: auth.tenant,
        userId: auth.user.id,
        role: auth.user.role,
        access: await resolveCalendarAccess({ companyId: auth.companyId, role: auth.user.role, featureFlags }),
        featureFlags,
        from: start,
        to: end,
        userFilter: auth.user.id,
        locale: "en",
      });
      return { today: feed.items.filter((item) => item.source === "event").length };
    };

    const [summary, appointments] = await Promise.all([
      getOperationsSummary({
        companyId: auth.companyId,
        scope: auth.tenant,
        projects: business && projects.canView ? { userId: auth.user.id, role, canManage: projects.canManage } : null,
        tasks: business && tasks.canView ? { userId: auth.user.id, role, canManage: tasks.canManage } : null,
        quotes: quotes.canView,
      }),
      todaysAppointments(),
    ]);
    return NextResponse.json({ success: true, summary: { ...summary, appointments } });
  } catch (error) {
    return internalError("GET /api/dashboard/operations", error);
  }
}
