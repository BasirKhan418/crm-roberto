import { NextRequest, NextResponse } from "next/server";

import { getAdminSession } from "@/app/api/admin/_shared";
import { listSubscriptionOverview } from "@/db/repository/subscriptions";
import { commercialErrorResponse, subscriptionOverviewCsv } from "@/lib/modules/commercial-http";
import { buildValidationError } from "@/utils/api/validation";
import { subscriptionListQuerySchema } from "@/validators/admin-commercial.schema";

/**
 * GET /api/admin/subscriptions (Super Admin, M09/B4): one row per company with its licence (or "legacy" when it has
 * none yet): plan, status, billing cycle, users used / limit, storage used / limit, add-ons, trial / renewal / period
 * dates, entitled module count. Filters status, planKey, search, expiringWithinDays; sort + order; page / limit.
 * ?format=csv exports every filtered row (≤ 10,000) as CSV. Unknown query keys → 400.
 */
export async function GET(request: NextRequest) {
  const session = await getAdminSession();
  if (!session.success) return session.response;
  const parsed = subscriptionListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams.entries()));
  if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
  try {
    if (parsed.data.format === "csv") {
      const result = await listSubscriptionOverview(parsed.data, { all: true });
      return subscriptionOverviewCsv(result.items, parsed.data.locale ?? "en");
    }
    const result = await listSubscriptionOverview(parsed.data);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return commercialErrorResponse(error, "GET /api/admin/subscriptions");
  }
}
