import { NextRequest, NextResponse } from "next/server";

import { loadPlanning } from "@/db/repository/planning";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { canViewProjectFinancials } from "@/lib/financials/access";
import type { PlanningResult } from "@/lib/planning/build-planning";
import { planningCacheKey, readPlanningCache, writePlanningCache } from "@/lib/planning/cache";
import { bypassesCache, planningToday } from "@/lib/planning/http";
import { internalError } from "@/lib/projects/http";
import { maskAbsences } from "@/lib/absences/privacy";
import { canSeeTeamAbsences } from "@/lib/absences/rules";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import { buildValidationError } from "@/utils/api/validation";
import { planningQuerySchema } from "@/validators/planning.schema";

/**
 * GET /api/planning?from&to&granularity&supervisorId&status&search (planning:view, feature businessCenter).
 * from / to are Luxembourg days, inclusive; max span day 1, week 7, month 42. Response cached 30 s per company +
 * query + today + the caller's projectFinancials flag (header x-planning-cache: hit | miss); every assignment,
 * absence, project and work-item write invalidates the company's entries. No money in the payload.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = planningQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });

    const query = parsed.data;
    const today = planningToday(query.asOf);
    const canViewFinancials = await canViewProjectFinancials(auth);
    const key = planningCacheKey(auth.companyId, {
      from: query.from,
      to: query.to,
      granularity: query.granularity,
      supervisorId: query.supervisorId ?? null,
      status: query.status ?? null,
      step: query.step ?? null,
      search: query.search ?? null,
      today,
      canViewFinancials,
    });
    const noCache = bypassesCache(request.headers.get("x-no-cache"));
    const absencePermissions = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: "absences", featureFlags: auth.company.featureFlags });
    const viewer = { userId: auth.user.id, canSeeTeamAbsences: canSeeTeamAbsences(absencePermissions) };
    if (!noCache) {
      const cached = await readPlanningCache<PlanningResult>(key);
      if (cached) return NextResponse.json({ success: true, ...maskAbsences(cached, viewer) }, { headers: { "x-planning-cache": "hit" } });
    }
    const result = await loadPlanning({ companyId: auth.companyId, scope: auth.tenant, query, today, canViewFinancials });
    if (!noCache) await writePlanningCache(key, result);
    return NextResponse.json({ success: true, ...maskAbsences(result, viewer) }, { headers: { "x-planning-cache": "miss" } });
  } catch (error) {
    return internalError("GET /api/planning", error);
  }
}

