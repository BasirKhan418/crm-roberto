import { NextResponse } from "next/server";

import { buildCalendarFeed, resolveCalendarAccess } from "@/lib/calendar/feed";
import { userLocale } from "@/lib/calendar/http";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { stripFinancials } from "@/lib/financials/strip";
import { internalError } from "@/lib/projects/http";
import { dayBounds, dayStartOffset } from "@/lib/tasks/dates";

const UPCOMING_DAYS = 7;
const UPCOMING_LIMIT = 15;

/**
 * GET /api/dashboard/upcoming (calendar:view, businessCenter) → `{success, items, total, range}`: the next 7 days of
 * the calendar feed for the caller (today's finished appointments left out) (their appointments and tasks, plus the deadlines of the modules they can view),
 * top 15 by start. No money.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "calendar", action: "view", feature: "businessCenter" });
    if (!auth.success) return auth.response;
    // Today (Europe/Luxembourg, so today's all-day deadlines are included) + the next 7 days.
    const now = new Date();
    const from = dayBounds(now).start;
    const to = dayStartOffset(now, UPCOMING_DAYS + 1);
    const access = await resolveCalendarAccess({ companyId: auth.companyId, role: auth.user.role, featureFlags: auth.company.featureFlags });
    const feed = await buildCalendarFeed({
      companyId: auth.companyObjectId,
      scope: auth.tenant,
      userId: auth.user.id,
      role: auth.user.role,
      access,
      featureFlags: auth.company.featureFlags,
      from,
      to,
      userFilter: auth.user.id,
      locale: userLocale(auth),
    });
    const sorted = feed.items
      .filter((item) => item.allDay || new Date(item.end ?? item.start).getTime() >= now.getTime())
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
    return NextResponse.json({
      success: true,
      items: stripFinancials("calendarItem", sorted.slice(0, UPCOMING_LIMIT), false),
      total: sorted.length,
      range: { from: from.toISOString(), to: to.toISOString() },
    });
  } catch (error) {
    return internalError("GET /api/dashboard/upcoming", error);
  }
}
