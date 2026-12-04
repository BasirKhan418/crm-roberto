import { NextRequest, NextResponse } from "next/server";

import { getConstructionDashboard, isDashboardError, resolveDashboardClock, type ConstructionDashboardData } from "@/db/repository/construction-dashboard";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { dashboardCacheKey, dashboardCacheVersion, minuteOf, readDashboardCache, writeDashboardCache } from "@/lib/construction/dashboard-cache";
import { registerConstructionDashboardListener } from "@/lib/construction/dashboard-listener";
import { DASHBOARD_MONEY_SORTS, type ConstructionDashboardResponse } from "@/lib/construction/dashboard-types";
import { canViewProjectFinancials } from "@/lib/financials/access";
import { createI18nKey } from "@/lib/i18n/messages";
import { bypassesCache } from "@/lib/planning/http";
import { accessibleProjectIds, isFieldStaffRole } from "@/lib/projects/access";
import { internalError } from "@/lib/projects/http";
import { testOverrideEnv } from "@/lib/testing/test-routes";
import { buildValidationError } from "@/utils/api/validation";
import { parseConstructionDashboardQuery } from "@/validators/construction-dashboard.schema";

registerConstructionDashboardListener();

type Cached = ConstructionDashboardData & { generatedAt: string };

/**
 * GET /api/construction/dashboard (M08 §4; constructionDashboard:view, feature construction).
 * Filters: period/year/month/quarter/startDate/endDate (from/to aliases), status, supervisorId, clientId, search,
 * upcomingDays, behindThresholdPts, page, limit, sort, order (validators/construction-dashboard.schema.ts; unknown
 * keys → 400; `asOf` only on test servers, M08-D5). Money (💶 keys) only with projectFinancials:view, otherwise ABSENT
 * (stripped server-side); a money sort without it → 403. Field staff see only their projects (M08-D9).
 * Cached 60 s per company version + query + money flag + restricted user + asOf minute (lib/construction/dashboard-cache.ts);
 * `x-no-cache: 1` bypasses the cache on test servers only.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "constructionDashboard", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;

    const parsed = parseConstructionDashboardQuery(request.nextUrl.searchParams, { allowAsOf: testOverrideEnv() === "test" });
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const query = parsed.data;

    const includeFinancials = await canViewProjectFinancials(auth);
    if (!includeFinancials && DASHBOARD_MONEY_SORTS.includes(query.sort)) {
      return NextResponse.json({ success: false, message: createI18nKey("construction.errors.moneySortForbidden") }, { status: 403 });
    }

    const now = new Date();
    const clock = resolveDashboardClock(query, now);
    const role = String(auth.user.role ?? "");
    const restrictedUser = isFieldStaffRole(role) ? auth.user.id : null;

    const noCache = bypassesCache(request.headers.get("x-no-cache"));
    let key: string | null = null;
    if (!noCache) {
      const version = await dashboardCacheVersion(auth.companyId);
      const { asOf: _asOf, ...filters } = query;
      void _asOf;
      key = dashboardCacheKey(auth.companyId, version, { filters, includeFinancials, restrictedUser, asOf: minuteOf(clock.asOf) });
      const cached = await readDashboardCache<Cached>(key);
      if (cached) return NextResponse.json({ ...cached, cached: true } satisfies ConstructionDashboardResponse);
    }

    const projectIds = restrictedUser ? await accessibleProjectIds({ companyId: auth.companyId, userId: auth.user.id, role, now: query.asOf ?? now }) : null;
    const data = await getConstructionDashboard({ companyId: auth.companyId, tenant: auth.tenant, query, includeFinancials, clock, projectIds });
    const result: Cached = { ...data, generatedAt: new Date().toISOString() };
    if (key) await writeDashboardCache(key, result);
    return NextResponse.json({ ...result, cached: false } satisfies ConstructionDashboardResponse);
  } catch (error) {
    if (isDashboardError(error)) return NextResponse.json({ success: false, message: error.messageKey }, { status: error.status });
    return internalError("GET /api/construction/dashboard", error);
  }
}
