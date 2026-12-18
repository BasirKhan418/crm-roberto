import { NextRequest, NextResponse } from "next/server";

import Team from "@/db/models/Team";
import WorkshopResource from "@/db/models/WorkshopResource";
import { loadCompanyPlanningContext, updatePlanningSettings } from "@/db/repository/planning-settings";
import { userLocale } from "@/lib/calendar/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { authorizePlanningConfig } from "@/lib/planning/route-auth";
import { planningGroupingsFor } from "@/lib/planning/sector-config";
import { internalError, readJson } from "@/lib/projects/http";
import { getClientIp } from "@/utils/api/request";
import { buildValidationError } from "@/utils/api/validation";
import { planningSettingsSchema } from "@/validators/planning-resources.schema";

/**
 * GET /api/settings/planning (planning:view or calendar:view): the company's planning profile (sector configuration),
 * working time, departments, internal agenda categories, birthday visibility and the groupings worth offering.
 * PATCH (planning:manage or settings:manage): Settings → Planning. Universal Planning spec (18 Dec 2026) §6, §7.
 */
export async function GET() {
  try {
    const planning = await authorizeCompanyRoute({ moduleKey: "planning", action: "view", feature: "businessCenter" });
    const auth = planning.success ? planning : await authorizeCompanyRoute({ moduleKey: "calendar", action: "view", feature: "businessCenter" });
    if (!auth.success) return planning.success ? auth.response : planning.response;
    const context = await loadCompanyPlanningContext(auth.companyObjectId, { locale: userLocale(auth), construction: auth.company.featureFlags.construction === true });
    const [teams, resources] = await Promise.all([
      Team.countDocuments({ companyId: auth.companyObjectId, archivedAt: null }),
      WorkshopResource.countDocuments({ companyId: auth.companyObjectId, archivedAt: null }),
    ]);
    const groupings = planningGroupingsFor(context.config, {
      teams,
      resources,
      departments: context.planning.departments.length,
      vehicles: context.config.profile === "workshop",
      clients: true,
    });
    return NextResponse.json({ success: true, industryKey: context.industryKey, config: context.config, groupings, planning: context.planning, agenda: context.agenda, inventory: { teams, resources } });
  } catch (error) {
    return internalError("GET /api/settings/planning", error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await authorizePlanningConfig();
    if (!auth.success) return auth.response;
    const parsed = planningSettingsSchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    await updatePlanningSettings({ companyId: auth.companyObjectId, userId: auth.user.id, input: parsed.data, ipAddress: getClientIp(request) });
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalError("PATCH /api/settings/planning", error);
  }
}
