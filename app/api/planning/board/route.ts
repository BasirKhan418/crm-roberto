import { NextRequest, NextResponse } from "next/server";

import { loadPlanningBoard } from "@/db/repository/planner";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import { canSeeTeamAbsences } from "@/lib/absences/rules";
import { userLocale } from "@/lib/calendar/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import type { BoardResult } from "@/lib/planning/board";
import { planningCacheKey, readPlanningCache, writePlanningCache } from "@/lib/planning/cache";
import { bypassesCache } from "@/lib/planning/http";
import { internalError } from "@/lib/projects/http";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import { buildValidationError } from "@/utils/api/validation";
import { planningBoardQuerySchema } from "@/validators/planning-resources.schema";

/**
 * GET /api/planning/board?from&to (planning:view, feature businessCenter; ≤ 42 days): the planner read model of every
 * sector (Universal Planning spec, 18 Dec 2026): people, teams, resources, projects, customer vehicles and the day
 * blocks of assignments, bookings, repair orders, absences (masked « Unavailable » unless the caller may see the type,
 * A04) and blocking internal events. Cached 30 s per company + range + viewer; every write invalidates it.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "planning", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    const parsed = planningBoardQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const absences = await getEffectiveModulePermissions({ companyId: auth.companyId, role: auth.user.role, moduleKey: "absences", featureFlags: auth.company.featureFlags });
    const viewer = { userId: auth.user.id, canSeeTeamAbsences: canSeeTeamAbsences(absences) };
    const key = planningCacheKey(auth.companyId, { board: 1, from: parsed.data.from, to: parsed.data.to, viewer: viewer.userId, types: viewer.canSeeTeamAbsences });
    const noCache = bypassesCache(request.headers.get("x-no-cache"));
    if (!noCache) {
      const cached = await readPlanningCache<BoardResult>(key);
      if (cached) return NextResponse.json({ success: true, ...cached }, { headers: { "x-planning-cache": "hit" } });
    }
    const context = await loadCompanyPlanningContext(auth.companyObjectId, { locale: userLocale(auth), construction: auth.company.featureFlags.construction === true });
    const board = await loadPlanningBoard({ companyId: auth.companyObjectId, scope: auth.tenant, from: parsed.data.from, to: parsed.data.to, viewer, settings: context.planning });
    if (!noCache) await writePlanningCache(key, board);
    return NextResponse.json({ success: true, ...board }, { headers: { "x-planning-cache": "miss" } });
  } catch (error) {
    return internalError("GET /api/planning/board", error);
  }
}
